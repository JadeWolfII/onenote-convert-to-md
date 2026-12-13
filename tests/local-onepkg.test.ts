import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Buffer } from "node:buffer";
import { deflateRawSync } from "node:zlib";
import { CabError, extractCab, listCabEntries, parseCab } from "../src/local/cab.ts";
import { collectOnepkgFiles, convertOnepkgFile } from "../src/local/onepkg.ts";

// --- helpers ---------------------------------------------------------------

interface TestEntry {
  name: string;
  data: Buffer;
}

const sample = (name: string, data: Buffer): TestEntry => ({ name, data });

/**
 * Builds a minimal single-folder cabinet (MS-CAB) with the given entries.
 * comp: 0 = stored, 1 = MSZIP (independent deflate streams with "CK" prefix),
 * 3 = LZX (payload produced by `lzxChunk` per <=32768-byte stream chunk).
 */
function buildCab(entries: TestEntry[], comp: 0 | 1 | 3, lzxChunk?: (chunk: Buffer, first: boolean) => Buffer): Buffer {
  const filesHeaderSize = entries.reduce((n, e) => n + 16 + Buffer.byteLength(e.name) + 1, 0);
  const coffFiles = 36 + 8; // header + one folder entry
  const coffCabStart = coffFiles + filesHeaderSize;

  const stream = Buffer.concat(entries.map((e) => e.data));
  const cfdata: Buffer[] = [];
  for (let o = 0; o < stream.length; o += 0x8000) {
    const raw = stream.subarray(o, Math.min(o + 0x8000, stream.length));
    const first = o === 0;
    if (comp === 0) {
      const h = Buffer.alloc(8);
      h.writeUInt16LE(raw.length, 4);
      h.writeUInt16LE(raw.length, 6);
      cfdata.push(Buffer.concat([h, raw]));
    } else if (comp === 1) {
      const z = deflateRawSync(raw);
      const h = Buffer.alloc(8);
      h.writeUInt16LE(2 + z.length, 4);
      h.writeUInt16LE(raw.length, 6);
      cfdata.push(Buffer.concat([h, Buffer.from("CK"), z]));
    } else {
      if (!lzxChunk) throw new Error("lzxChunk required for comp=3");
      const z = lzxChunk(raw, first);
      const h = Buffer.alloc(8);
      h.writeUInt16LE(z.length, 4);
      h.writeUInt16LE(raw.length, 6);
      cfdata.push(Buffer.concat([h, z]));
    }
  }
  const folderData = Buffer.concat(cfdata);

  const header = Buffer.alloc(36);
  header.write("MSCF", 0, "latin1");
  header.writeUInt32LE(coffCabStart + folderData.length, 8); // cbCabinet
  header.writeUInt32LE(coffFiles, 16);
  header.writeUInt8(3, 24); // versionMinor
  header.writeUInt8(1, 25); // versionMajor
  header.writeUInt16LE(1, 26); // cFolders
  header.writeUInt16LE(entries.length, 28); // cFiles
  header.writeUInt16LE(0, 30); // flags
  header.writeUInt16LE(0, 32); // setID
  header.writeUInt16LE(0, 34); // iCabinet

  const folder = Buffer.alloc(8);
  folder.writeUInt32LE(coffCabStart, 0);
  folder.writeUInt16LE(cfdata.length, 4);
  folder.writeUInt16LE(comp === 3 ? (LZX_W_BITS << 8) | 3 : comp, 6); // typeCompress

  const fileTable: Buffer[] = [];
  let uoff = 0;
  for (const e of entries) {
    const f = Buffer.alloc(16);
    f.writeUInt32LE(e.data.length, 0);
    f.writeUInt32LE(uoff, 4);
    f.writeUInt16LE(0, 8); // iFolder
    f.writeUInt16LE(0, 10); // date
    f.writeUInt16LE(0, 12); // time
    f.writeUInt16LE(0x20, 14); // attribs: ARCH
    fileTable.push(Buffer.concat([f, Buffer.from(e.name + "\0", "latin1")]));
    uoff += e.data.length;
  }
  return Buffer.concat([header, folder, ...fileTable, folderData]);
}

// --- minimal LZX encoder (test-only) ---------------------------------------
//
// Emits valid LZX streams for w_bits = 15: one VERBATIM block whose main tree
// gives every used symbol (literals 0..255, match codes 256..495) an 8-bit
// canonical code, a fixed pre-tree (symbol 0 -> "0", 8 -> "10", 9 -> "11"),
// an all-zero length tree, and optionally UNCOMPRESSED blocks. Bit packing
// matches the decoder: bits are consumed MSB-first within 16-bit LE words.

const LZX_W_BITS = 15;
const MAIN_SYMBOLS = 256 + 240; // 256 literals + (slots[0]=30) * 8 match codes

// position slot 3 for w_bits=15: base 3, footer bits 0 -> match distance 1
const SLOT3 = { base: 3, footerBits: 0 };

class BitWriter {
  private bits: number[] = [];
  private rawFromBit = -1; // bit offset where literal (non-word-swapped) bytes begin
  push(v: number, n: number): void {
    for (let i = n - 1; i >= 0; i--) this.bits.push((v >>> i) & 1);
  }
  get length(): number {
    return this.bits.length;
  }
  /** Marks the current position as the start of raw bytes (uncompressed-block payload). */
  markRaw(): void {
    this.rawFromBit = this.bits.length;
  }
  /** Uncompressed-block alignment: pad to a 16-bit boundary, or insert 16 zero bits when already aligned. */
  align16Skip(): void {
    if (this.bits.length % 16 !== 0) {
      while (this.bits.length % 16 !== 0) this.bits.push(0);
    } else {
      this.push(0, 16);
    }
  }
  toBytes(): Buffer {
    const bits = [...this.bits];
    while (bits.length % 8 !== 0) bits.push(0);
    const out = Buffer.alloc(bits.length / 8);
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      out[i / 8] = b;
    }
    // 16-bit LE words: swap each byte pair — but only inside the bit-packed
    // region; raw bytes (uncompressed-block payload) stay in literal order
    const rawByte = this.rawFromBit < 0 ? out.length : this.rawFromBit / 8;
    for (let i = 0; i + 1 < rawByte; i += 2) {
      const t = out[i];
      out[i] = out[i + 1];
      out[i + 1] = t;
    }
    return out;
  }
}

// fixed pre-tree: symbol 0 -> len 1 (code "0"), symbols 8, 9 -> len 2 (codes "10", "11")
const PT_LEN = [1, 0, 0, 0, 0, 0, 0, 0, 2, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

function writePreTree(w: BitWriter): void {
  for (let i = 0; i < 20; i++) w.push(PT_LEN[i], 4);
}

function preSym(w: BitWriter, s: number): void {
  if (s === 0) w.push(0, 1);
  else if (s === 8) w.push(2, 2);
  else if (s === 9) w.push(3, 2);
  else throw new Error(`test pre-tree does not cover symbol ${s}`);
}

/**
 * Emits code lengths [from,end) via the pre-tree. The decoder computes
 * newLen = (bitlen[i]_stale + 17 - sym) % 17 — the delta is against the
 * slot's value from the PREVIOUS block (0 on the first block), not against
 * the previous element — so `prevLens` persists across blocks per tree.
 */
function writeLengths(w: BitWriter, lens: number[], from: number, end: number, prevLens: number[]): void {
  for (let i = from; i < end; i++) {
    preSym(w, (prevLens[i] + 17 - lens[i]) % 17);
    prevLens[i] = lens[i];
  }
}

/** Per-cabinet encoder state: stale-slot values of the trees across blocks of one folder stream. */
interface LzxEncoderState {
  prevMt: number[];
  prevLt: number[];
}
const newLzxState = (): LzxEncoderState => ({ prevMt: new Array(MAIN_SYMBOLS).fill(0), prevLt: new Array(249).fill(0) });

interface Lit {
  lit: number;
}
interface Match {
  slot: number;
  footer: number;
  lenHeader: number;
}
type Op = Lit | Match;

const isMatch = (op: Op): op is Match => (op as Match).slot !== undefined;

/** Encodes one CFDATA payload: a single VERBATIM block built from ops. `first` adds the translation bit. */
function lzxVerbatimChunk(ops: Op[], first: boolean, state: LzxEncoderState): Buffer {
  let blockSize = 0;
  const used = new Set<number>();
  for (const op of ops) {
    if (isMatch(op)) {
      blockSize += op.lenHeader + 2;
      used.add(256 + (op.slot << 3) + op.lenHeader);
    } else {
      blockSize += 1;
      used.add(op.lit);
    }
  }
  // main tree: literals 0..254 plus the used match codes all get length 8,
  // padded with literal 255 when no match code is used — exactly 256 symbols
  // of length 8 -> complete (Kraft-equal) code
  const lens = new Array(MAIN_SYMBOLS).fill(0);
  for (let s = 0; s <= 254; s++) lens[s] = 8;
  let len8 = 255;
  for (const s of used) {
    if (s >= 256) {
      lens[s] = 8;
      len8++;
    }
  }
  if (len8 < 256) lens[255] = 8; // pad to a complete code (literal 255 stays unused)
  if (len8 > 256) throw new Error("test tree overflow: more than 256 length-8 symbols");
  // canonical codes: length-8 symbols in ascending symbol order
  const code = new Map<number, number>();
  let rank = 0;
  for (let s = 0; s < MAIN_SYMBOLS; s++) if (lens[s] === 8) code.set(s, rank++);

  const w = new BitWriter();
  if (first) w.push(0, 1); // translation off
  w.push(1, 3); // VERBATIM block
  w.push(blockSize, 24);
  writePreTree(w);
  writeLengths(w, lens, 0, 256, state.prevMt);
  writePreTree(w);
  writeLengths(w, lens, 256, MAIN_SYMBOLS, state.prevMt);
  writePreTree(w);
  writeLengths(w, new Array(249).fill(0), 0, 249, state.prevLt); // length tree: all zero

  for (const op of ops) {
    if (isMatch(op)) {
      w.push(code.get(256 + (op.slot << 3) + op.lenHeader)!, 8);
      const fb = op.slot === 3 ? SLOT3.footerBits : 0;
      if (fb > 0) w.push(op.footer, fb);
    } else {
      w.push(code.get(op.lit)!, 8);
    }
  }
  return w.toBytes();
}

/** Encodes one CFDATA payload: a single UNCOMPRESSED block (raw bytes). */
function lzxUncompressedChunk(data: Buffer, first: boolean): Buffer {
  const w = new BitWriter();
  if (first) w.push(0, 1); // translation off
  w.push(3, 3); // UNCOMPRESSED block
  w.push(data.length, 24);
  w.align16Skip();
  for (const r of [1, 1, 1]) {
    // R0, R1, R2 as raw little-endian u32
    w.push(r & 0xff, 8);
    w.push((r >> 8) & 0xff, 8);
    w.push((r >> 16) & 0xff, 8);
    w.push((r >>> 24) & 0xff, 8);
  }
  w.markRaw(); // from here on, bytes are literal (the decoder copies them raw)
  for (const b of data) w.push(b, 8);
  if (data.length & 1) w.push(0, 8); // padding byte after odd-sized block
  return w.toBytes();
}

/** ops for a verbatim chunk that reproduces `data` byte-for-byte (all literals). */
const literalOps = (data: Buffer): Op[] => [...data].map((b) => ({ lit: b }) as Op);

// --- cabinet container -----------------------------------------------------

test("parseCab rejects non-cabinet data", () => {
  assert.throws(() => parseCab(Buffer.from("not a cabinet at all........")), CabError);
});

test("stored cabinet: entries round-trip byte-identical", () => {
  const entries = [
    sample("A.one", Buffer.alloc(100, 0x41)),
    sample("B.one", Buffer.from("hello cabinet".repeat(5000))), // > 32 KiB, spans CFDATA
    sample("notes.txt", Buffer.from([0, 1, 2, 255])),
  ];
  const cab = buildCab(entries, 0);
  const listed = listCabEntries(cab);
  assert.deepEqual(
    listed.map((l) => l.name),
    ["A.one", "B.one", "notes.txt"],
  );
  const out = extractCab(cab);
  assert.equal(out.length, 3);
  for (let i = 0; i < entries.length; i++) {
    assert.equal(out[i].name, entries[i].name);
    assert.ok(out[i].data.equals(entries[i].data), `entry ${entries[i].name} differs`);
  }
});

test("MSZIP cabinet: entries round-trip byte-identical", () => {
  const big = Buffer.alloc(70000);
  for (let i = 0; i < big.length; i++) big[i] = (i * 31 + (i >> 7)) & 0xff;
  const entries = [sample("A.one", big), sample("B.one", Buffer.from("small"))];
  const cab = buildCab(entries, 1);
  const out = extractCab(cab);
  assert.equal(out.length, 2);
  for (let i = 0; i < entries.length; i++) {
    assert.ok(out[i].data.equals(entries[i].data), `entry ${entries[i].name} differs`);
  }
});

test("LZX cabinet: verbatim block with literals and a match round-trips", () => {
  // "Hello" + match(distance 1, len 2) -> "Hellooo"
  const data = Buffer.from("Hellooo", "latin1");
  const ops: Op[] = [...Buffer.from("Hello", "latin1")].map((b) => ({ lit: b }) as Op);
  ops.push({ slot: 3, footer: 0, lenHeader: 0 });
  const state = newLzxState();
  const cab = buildCab([sample("A.one", data)], 3, (chunk, first) => {
    assert.ok(chunk.equals(data));
    return lzxVerbatimChunk(ops, first, state);
  });
  const out = extractCab(cab);
  assert.equal(out.length, 1);
  assert.ok(out[0].data.equals(data), `got ${JSON.stringify(out[0].data.toString("latin1"))}`);
});

test("LZX cabinet: uncompressed block (odd size, padding byte) round-trips", () => {
  const data = Buffer.from([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130]); // 13 bytes, odd
  const cab = buildCab([sample("A.one", data)], 3, (chunk, first) => lzxUncompressedChunk(chunk, first));
  const out = extractCab(cab);
  assert.ok(out[0].data.equals(data));
});

test("LZX cabinet: window persists across CFDATA blocks", () => {
  // 40000 bytes -> two CFDATAs; the second starts with a distance-1 match that
  // copies the last byte of the first CFDATA (window state must survive)
  const data = Buffer.alloc(40000);
  for (let i = 0; i < data.length; i++) data[i] = (i * 7 + 13) % 251;
  data[32768] = data[32767];
  data[32769] = data[32767];
  const chunk2ops: Op[] = [{ slot: 3, footer: 0, lenHeader: 0 }];
  for (let i = 32770; i < data.length; i++) chunk2ops.push({ lit: data[i] });
  const state = newLzxState();
  const cab = buildCab([sample("big.one", data)], 3, (chunk, first) => {
    if (chunk.length === 0x8000) return lzxVerbatimChunk(literalOps(chunk), first, state);
    assert.ok(chunk.equals(data.subarray(0x8000)));
    return lzxVerbatimChunk(chunk2ops, first, state);
  });
  const out = extractCab(cab);
  assert.equal(out.length, 1);
  assert.equal(out[0].data.length, data.length);
  assert.ok(out[0].data.equals(data), "40000-byte LZX stream differs");
});

test("quantum compression is rejected with a clear error", () => {
  const cab = buildCab([sample("A.one", Buffer.alloc(10))], 0);
  cab.writeUInt16LE(2, 42); // typeCompress = Quantum
  assert.throws(() => extractCab(cab), /Quantum/);
});

test("multi-part cabinets are rejected", () => {
  const cab = buildCab([sample("A.one", Buffer.alloc(10))], 0);
  cab.writeUInt16LE(1, 30); // flags: PREV_CABINET
  assert.throws(() => parseCab(cab), /multi-part/);
});

// --- .onepkg collection + conversion ----------------------------------------

test("collectOnepkgFiles finds .onepkg recursively and ignores ._ files", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "onepkg-collect-"));
  fs.mkdirSync(path.join(dir, "sub"), { recursive: true });
  fs.writeFileSync(path.join(dir, "a.onepkg"), Buffer.alloc(0));
  fs.writeFileSync(path.join(dir, "sub", "b.onepkg"), Buffer.alloc(0));
  fs.writeFileSync(path.join(dir, "c.one"), Buffer.alloc(0));
  fs.writeFileSync(path.join(dir, "._a.onepkg"), Buffer.alloc(0));
  const found = await collectOnepkgFiles(dir);
  assert.deepEqual(
    found.map((f) => path.basename(f)).sort(),
    ["a.onepkg", "b.onepkg"],
  );
  assert.deepEqual(await collectOnepkgFiles(path.join(dir, "a.onepkg")), [path.join(dir, "a.onepkg")]);
  assert.deepEqual(await collectOnepkgFiles(path.join(dir, "c.one")), []);
});

test("convertOnepkgFile rejects a cabinet without .one entries", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "onepkg-conv-"));
  const pkg = buildCab([sample("readme.txt", Buffer.from("no sections here"))], 0);
  const pkgPath = path.join(dir, "empty.onepkg");
  fs.writeFileSync(pkgPath, pkg);
  await assert.rejects(() => convertOnepkgFile(pkgPath, { outDir: path.join(dir, "out") }), /no \.one section files/);
});

test("convertOnepkgFile surfaces a parse error for a corrupt .one entry", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "onepkg-conv-"));
  const pkg = buildCab([sample("Broken.one", Buffer.from("not an MS-ONESTORE file......."))], 0);
  const pkgPath = path.join(dir, "broken.onepkg");
  fs.writeFileSync(pkgPath, pkg);
  await assert.rejects(() => convertOnepkgFile(pkgPath, { outDir: path.join(dir, "out") }));
});
