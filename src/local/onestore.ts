// MS-ONESTORE revision-store reader for OneNote `.one` / `.onetoc2` files —
// container layer (header, FileNodeListFragments, node graph).
//
// Layout (validated empirically on real samples, see
// knowledge/reference/local-onenote-formats.md "Spike 2"):
//   1024-byte header → root FileNodeListFragment @0x400 → FileNode graph →
//   object space manifest lists → revision manifest lists → object groups →
//   object declarations (0x0A4…) whose fnd carries a chunk ref to object data.
//
// Object data chunks are NOT compressed: the 4-byte `0x80000000` at chunk starts
// is the ObjectSpaceObjectStreamHeader (Count=0, OsidStreamNotPresent=1) of the
// ObjectSpaceObjectPropSet — see one-store.ts for the full parser.

import { Buffer } from "node:buffer";

export const FILE_TYPE_ONE = "7b5c52e4-d88c-4da7-aeb1-5378d02996d3";
export const FILE_TYPE_ONETOC2 = "43ff2fa1-efd9-4c76-9ee2-10ea5722765f";

const FRAGMENT_MAGIC = 0xa4567ab1f5f7f4c4n;
const FRAGMENT_FOOTER = 0x8bc215c38233ba4bn;
const ROOT_FRAGMENT_OFFSET = 0x400;

// FileNode header (u32 LE): bits 0–9 FileNodeID, 10–22 Size,
// 23–24 StpFormat, 25–26 CbFormat, 27–30 BaseType (0 inline, 1 data, 2 list),
// bit 31 reserved.
const STP_SIZES = [8, 4, 2, 4];
const CB_SIZES = [4, 8, 1, 2];

export interface FileNode {
  offset: number;
  id: number;
  size: number;
  baseType: number;
  stpFormat: number;
  cbFormat: number;
  fnd: Buffer;
  /** Decoded chunk reference when baseType is 1 or 2. */
  ref?: { stp: number; cb: number };
}

export interface OneStoreObject {
  /** Object id (compact id) within the object space. */
  objectId: number;
  jcid: number;
  /** JCID.IsPropertySet (bit 0x20000) — property-set object (ObjectSpaceObjectPropSet). */
  isPropertySet: boolean;
  /** JCID.IsFileData — binary file data object (images/attachments). */
  isFileData: boolean;
  /** Chunk reference to the (possibly compressed) object data. */
  ref: { stp: number; cb: number };
}

export class OneStoreError extends Error {}

function readU32(buf: Buffer, off: number): number {
  return buf.readUInt32LE(off);
}

function readU64(buf: Buffer, off: number): bigint {
  return buf.readBigUInt64LE(off);
}

/** guidFileType of the file header (bytes 0–16, mixed-endian GUID). */
export function fileTypeGuid(buf: Buffer): string {
  const b = buf.subarray(0, 16);
  const hex = (o: number, n: number) =>
    [...b.subarray(o, o + n)].reverse().map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${hex(0, 4)}-${hex(4, 2)}-${hex(6, 2)}-${b.subarray(8, 10).toString("hex")}-${b.subarray(10, 16).toString("hex")}`;
}

/** Parses the FileNode at `off`; advances by its Size. */
function parseFileNode(buf: Buffer, off: number): FileNode {
  const hdr = readU32(buf, off);
  const size = (hdr >> 10) & 0x1fff;
  if (size === 0) throw new OneStoreError(`zero-size FileNode at 0x${off.toString(16)}`);
  if (size < 4 || off + size > buf.length) {
    throw new OneStoreError(`corrupt FileNode at 0x${off.toString(16)} (size ${size})`);
  }
  const stpFormat = (hdr >> 23) & 0x3;
  const cbFormat = (hdr >> 25) & 0x3;
  const baseType = (hdr >> 27) & 0xf;
  const fnd = buf.subarray(off + 4, off + size);
  const node: FileNode = { offset: off, id: hdr & 0x3ff, size, baseType, stpFormat, cbFormat, fnd };
  if (baseType === 1 || baseType === 2) {
    const stpSize = STP_SIZES[stpFormat];
    const cbSize = CB_SIZES[cbFormat];
    const readLE = (o: number, n: number) =>
      n === 8 ? Number(fnd.readBigUInt64LE(o)) : fnd.readUIntLE(o, n);
    let stp = readLE(0, stpSize);
    let cb = readLE(stpSize, cbSize);
    if (stpFormat === 2 || stpFormat === 3) stp *= 8;
    if (cbFormat === 2 || cbFormat === 3) cb *= 8;
    node.ref = { stp, cb };
  }
  return node;
}

/** Walks one FileNodeListFragment, returning its FileNodes (terminator excluded). */
export function readFragmentNodes(buf: Buffer, off: number, size: number): FileNode[] {
  const magic = readU64(buf, off);
  if (magic !== FRAGMENT_MAGIC) {
    throw new OneStoreError(`bad fragment magic at 0x${off.toString(16)}`);
  }
  const footer = readU64(buf, off + size - 8);
  if (footer !== FRAGMENT_FOOTER) {
    throw new OneStoreError(`bad fragment footer at 0x${off.toString(16)}`);
  }
  const nodes: FileNode[] = [];
  let p = off + 16;
  const end = off + size - 20; // nextFragment (12) + footer (8)
  while (p + 4 <= end) {
    let node: FileNode;
    try {
      node = parseFileNode(buf, p);
    } catch (e) {
      if ((e as Error).message.startsWith("zero-size")) break; // padding before nextFragment
      throw e;
    }
    if (node.id === 0x0ff) break; // ChunkTerminatorFND
    nodes.push(node);
    p += node.size;
  }
  return nodes;
}

/** Walks a whole file node list (all fragments via nextFragment). */
export function readNodeList(buf: Buffer, stp: number, cb: number): FileNode[] {
  const out: FileNode[] = [];
  let p = stp;
  let remaining = cb;
  let guard = 0;
  while (remaining > 0 && guard++ < 100000) {
    const nodes = readFragmentNodes(buf, p, remaining);
    out.push(...nodes);
    // nextFragment at fragment end - 20: FileChunkReference64x32 = stp u64, cb u32
    const nfOff = p + remaining - 20;
    if (nfOff + 12 > buf.length) throw new OneStoreError(`bad nextFragment at 0x${nfOff.toString(16)}`);
    const nfStp = readU64(buf, nfOff);
    const nfCb = readU32(buf, nfOff + 8);
    if (nfCb === 0 && nfStp === 0xffff_ffff_ffff_ffffn) break; // fcrNil
    p = Number(nfStp);
    remaining = nfCb;
  }
  return out;
}

export interface OneStoreFile {
  buf: Buffer;
  fileType: string;
  /** Root file node list nodes. */
  rootNodes: FileNode[];
}

export function parseOneStore(buf: Buffer): OneStoreFile {
  if (buf.length < 0x400 + 28) throw new OneStoreError("file too small for an MS-ONESTORE header");
  const fileType = fileTypeGuid(buf);
  if (fileType !== FILE_TYPE_ONE && fileType !== FILE_TYPE_ONETOC2) {
    throw new OneStoreError(`not an MS-ONESTORE file (guidFileType=${fileType})`);
  }
  // root fragment offset/size live in the header (@0x9c/0xa0 area); the root
  // fragment is documented at 0x400 with size 0x400 — verify magic there.
  const rootNodes = readFragmentNodes(buf, ROOT_FRAGMENT_OFFSET, 0x400);
  return { buf, fileType, rootNodes };
}

/**
 * Collects the objects of the latest revision of every object space:
 * objectId → object declaration (jcid + data chunk ref).
 * Follows: root list → 0x008 object-space manifest lists → 0x010 revision
 * manifest start (last one wins) → 0x0B0 object group → 0x0A4 declarations.
 */
export function collectObjects(file: OneStoreFile): Map<number, OneStoreObject> {
  const { buf, rootNodes } = file;
  const objects = new Map<number, OneStoreObject>();
  for (const node of rootNodes) {
    if (node.id !== 0x008 || !node.ref) continue; // ObjectSpaceManifestListReferenceFND
    const manifest = readNodeList(buf, node.ref.stp, node.ref.cb);
    // find the LAST revision manifest start (0x010) — the active revision
    let revRef: { stp: number; cb: number } | null = null;
    for (const m of manifest) if (m.id === 0x010 && m.ref) revRef = m.ref;
    if (!revRef) continue;
    const revList = readNodeList(buf, revRef.stp, revRef.cb);
    for (const r of revList) {
      if (r.id !== 0x0b0 || !r.ref) continue; // object group reference
      const group = readNodeList(buf, r.ref.stp, r.ref.cb);
      for (const g of group) {
        if (g.id !== 0x0a4 || !g.ref) continue; // ObjectDeclaration2RefCountFND
        // fnd = chunkref + objectId u32 + jcid u32 + refcount u16(?)…
        const rest = g.fnd.subarray(STP_SIZES[g.stpFormat] + CB_SIZES[g.cbFormat]);
        if (rest.length < 8) continue;
        const objectId = rest.readUInt32LE(0);
        const jcid = rest.readUInt32LE(4);
        objects.set(objectId, {
          objectId,
          jcid,
          isPropertySet: (jcid & 0x20000) !== 0,
          isFileData: (jcid & 0x00080000) !== 0,
          ref: g.ref,
        });
      }
    }
  }
  return objects;
}

/**
 * Returns the raw object-data chunk. Object data is stored uncompressed — the
 * 4-byte 0x80000000 leader on many chunks is the ObjectSpaceObjectStreamHeader
 * (Count=0, OsidStreamNotPresent=1), not a compression signature.
 */
export function readObjectData(buf: Buffer, ref: { stp: number; cb: number }): Buffer {
  return buf.subarray(ref.stp, ref.stp + ref.cb);
}
