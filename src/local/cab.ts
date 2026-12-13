// Microsoft Cabinet (.cab / .onepkg) container parsing — MS-CAB format.
//
// A .onepkg file is a single-folder cabinet whose CFFILE entries are the
// notebook's `.one` section files. Supports the compression types that occur
// in practice: none (0), MSZIP (1, via node:zlib) and LZX (3, via ./lzx.ts).
// Quantum (2) and multi-part cabinets are rejected with a clear error.

import { inflateRawSync } from "node:zlib";
import { LzxDecoder } from "./lzx.ts";

export class CabError extends Error {
  constructor(msg: string) {
    super(`CAB: ${msg}`);
    this.name = "CabError";
  }
}

export interface CabEntry {
  /** Entry name as stored in the cabinet (usually a plain file name). */
  name: string;
  /** Uncompressed size in bytes. */
  size: number;
  data: Buffer;
}

interface CabFolder {
  coffCabStart: number;
  cfdataCount: number;
  comptype: number; // typeCompress & 0x0f
  compdata: number; // typeCompress >> 8 (LZX window bits)
}

interface CabFileRef {
  name: string;
  size: number;
  folder: number;
  offset: number; // uoffFolderStart: offset into the folder's uncompressed stream
}

const COMPTYPE_NONE = 0x0000;
const COMPTYPE_MSZIP = 0x0001;
const COMPTYPE_QUANTUM = 0x0002;
const COMPTYPE_LZX = 0x0003;

const FLAG_PREV_CABINET = 0x0001;
const FLAG_NEXT_CABINET = 0x0002;
const FLAG_RESERVE_PRESENT = 0x0004;

// iFolder values that mean "continued in another cabinet" — unsupported here
const IFOLDER_CONTINUED = new Set([0xfffd, 0xfffe, 0xffff]);

/** Parses the cabinet header, folder table and file table (no decompression). */
export function parseCab(buf: Buffer): { folders: CabFolder[]; files: CabFileRef[]; cbCFData: number } {
  if (buf.length < 36 || buf.toString("latin1", 0, 4) !== "MSCF") {
    throw new CabError("not a Microsoft Cabinet file (missing MSCF signature)");
  }
  const cbCabinet = buf.readUInt32LE(8);
  const coffFiles = buf.readUInt32LE(16);
  const cFolders = buf.readUInt16LE(26);
  const cFiles = buf.readUInt16LE(28);
  const flags = buf.readUInt16LE(30);
  const iCabinet = buf.readUInt16LE(34);
  if (cbCabinet > buf.length) throw new CabError("truncated cabinet (cbCabinet beyond EOF)");
  if (cFolders === 0 || cFiles === 0) throw new CabError("cabinet has no folders/files");
  if (iCabinet !== 0 || (flags & (FLAG_PREV_CABINET | FLAG_NEXT_CABINET))) {
    throw new CabError("multi-part cabinets are not supported");
  }

  let cbCFFolder = 0;
  let cbCFData = 0;
  let folderArrayOff = 36;
  if (flags & FLAG_RESERVE_PRESENT) {
    if (buf.length < 40) throw new CabError("truncated cabinet header");
    const cbCFHeader = buf.readUInt16LE(36); // low word of the 32-bit size
    cbCFFolder = buf.readUInt8(38);
    cbCFData = buf.readUInt8(39);
    folderArrayOff = 40 + cbCFHeader;
  }

  const folders: CabFolder[] = [];
  let off = folderArrayOff;
  for (let i = 0; i < cFolders; i++) {
    if (off + 8 > buf.length) throw new CabError("truncated folder table");
    const typeCompress = buf.readUInt16LE(off + 6);
    folders.push({
      coffCabStart: buf.readUInt32LE(off),
      cfdataCount: buf.readUInt16LE(off + 4),
      comptype: typeCompress & 0x0f,
      compdata: typeCompress >> 8,
    });
    off += 8 + cbCFFolder;
  }

  const files: CabFileRef[] = [];
  off = coffFiles;
  for (let i = 0; i < cFiles; i++) {
    if (off + 16 > buf.length) throw new CabError("truncated file table");
    const nameStart = off + 16;
    const nul = buf.indexOf(0, nameStart);
    if (nul < 0) throw new CabError("truncated file name");
    files.push({
      name: buf.toString("utf8", nameStart, nul),
      size: buf.readUInt32LE(off),
      offset: buf.readUInt32LE(off + 4),
      folder: buf.readUInt16LE(off + 8),
    });
    off = nul + 1;
  }
  return { folders, files, cbCFData };
}

/**
 * Decompresses one folder's CFDATA blocks into its full uncompressed stream.
 * The window (LZX) / dictionary (MSZIP) state is per folder, so blocks must
 * be fed in order.
 */
/**
 * Safety cap on decompressed size. 2 GiB per folder / 8 GiB per cabinet is
 * far above any real OneNote section file, but bounds what a malformed
 * cabinet can make the process allocate.
 */
export const MAX_FOLDER_UNCOMPRESSED = 2 * 1024 * 1024 * 1024;
export const MAX_CAB_UNCOMPRESSED = 8 * 1024 * 1024 * 1024;

export function extractCabFolder(
  buf: Buffer,
  folder: CabFolder,
  cbCFData = 0,
  maxUncompressed = MAX_FOLDER_UNCOMPRESSED,
): Buffer {
  const cfdataHeaderSize = 8 + cbCFData; // csum(4) + cbData(2) + cbUncomp(2) [+ per-CFDATA reserve]
  const chunks: Buffer[] = [];
  let off = folder.coffCabStart;
  let lzx: LzxDecoder | null = null;
  let total = 0;
  for (let i = 0; i < folder.cfdataCount; i++) {
    if (off + 8 > buf.length) throw new CabError("truncated CFDATA header");
    const cbData = buf.readUInt16LE(off + 4);
    const cbUncomp = buf.readUInt16LE(off + 6);
    total += cbUncomp;
    if (total > maxUncompressed) throw new CabError(`folder decompressed size exceeds the ${maxUncompressed}-byte safety limit`);
    const dataOff = off + cfdataHeaderSize;
    if (dataOff + cbData > buf.length) throw new CabError("truncated CFDATA payload");
    const comp = buf.subarray(dataOff, dataOff + cbData);
    switch (folder.comptype) {
      case COMPTYPE_NONE:
        if (cbData !== cbUncomp) throw new CabError("stored CFDATA size mismatch");
        chunks.push(Buffer.from(comp));
        break;
      case COMPTYPE_MSZIP: {
        // each CFDATA is an independent deflate stream prefixed with "CK"
        if (comp.length < 2 || comp[0] !== 0x43 || comp[1] !== 0x4b) {
          throw new CabError("MSZIP CFDATA missing CK signature");
        }
        const out = inflateRawSync(comp.subarray(2), { finishFlush: 0 });
        if (out.length !== cbUncomp) throw new CabError(`MSZIP CFDATA size mismatch (${out.length} != ${cbUncomp})`);
        chunks.push(out);
        break;
      }
      case COMPTYPE_LZX: {
        if (!lzx) lzx = new LzxDecoder(folder.compdata);
        chunks.push(Buffer.from(lzx.decodeCfdata(comp, cbUncomp, i)));
        break;
      }
      case COMPTYPE_QUANTUM:
        throw new CabError("Quantum compression is not supported");
      default:
        throw new CabError(`unknown compression type ${folder.comptype}`);
    }
    off = dataOff + cbData;
  }
  return Buffer.concat(chunks);
}

/** Extracts every file entry of the cabinet (all folders). */
export function extractCab(buf: Buffer): CabEntry[] {
  const { folders, files, cbCFData } = parseCab(buf);
  const folderStreams: Buffer[] = [];
  let total = 0;
  for (const f of folders) {
    const stream = extractCabFolder(buf, f, cbCFData, MAX_CAB_UNCOMPRESSED - total);
    total += stream.length;
    if (total > MAX_CAB_UNCOMPRESSED) throw new CabError(`cabinet decompressed size exceeds the ${MAX_CAB_UNCOMPRESSED}-byte safety limit`);
    folderStreams.push(stream);
  }
  const entries: CabEntry[] = [];
  for (const f of files) {
    if (IFOLDER_CONTINUED.has(f.folder)) {
      throw new CabError(`entry ${f.name} continues in another cabinet (multi-part not supported)`);
    }
    if (f.folder >= folders.length) throw new CabError(`entry ${f.name} has invalid folder index`);
    const stream = folderStreams[f.folder];
    if (f.offset + f.size > stream.length) throw new CabError(`entry ${f.name} beyond folder data`);
    entries.push({ name: f.name, size: f.size, data: stream.subarray(f.offset, f.offset + f.size) });
  }
  return entries;
}

/** Lists entry names/sizes without decompressing (header parse only). */
export function listCabEntries(buf: Buffer): { name: string; size: number }[] {
  return parseCab(buf).files.map((f) => ({ name: f.name, size: f.size }));
}
