import { test } from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import {
  FILE_TYPE_ONE,
  OneStoreError,
  collectObjects,
  fileTypeGuid,
  parseOneStore,
  readFragmentNodes,
} from "../src/local/onestore.ts";

// --- tiny synthetic MS-ONESTORE builder -------------------------------------
// header(1024) + root fragment(0x400) with one 0x008 node -> manifest fragment
// with one 0x010 node -> revision fragment with one 0x0B0 node -> object group
// fragment with one 0x0A4 declaration pointing at 8 bytes of "object data".

function guidBytes(guid: string): Buffer {
  const hex = guid.replace(/-/g, "");
  const b = Buffer.from(hex, "hex");
  // mixed-endian: first 3 fields reversed
  return Buffer.concat([b.subarray(0, 4).reverse(), b.subarray(4, 6).reverse(), b.subarray(6, 8).reverse(), b.subarray(8, 16)]);
}

function fnode(id: number, fnd: Buffer, baseType = 0, stpFormat = 0, cbFormat = 0): Buffer {
  const size = 4 + fnd.length;
  const hdr = (id & 0x3ff) | ((size & 0x1fff) << 10) | (stpFormat << 23) | (cbFormat << 25) | (baseType << 27) | 0x80000000;
  const b = Buffer.alloc(size);
  b.writeUInt32LE(hdr >>> 0, 0);
  fnd.copy(b, 4);
  return b;
}

function chunkRef(stp: number, cb: number): Buffer {
  // stp u64 + cb u32 (64x32), uncompressed formats
  const b = Buffer.alloc(12);
  b.writeBigUInt64LE(BigInt(stp), 0);
  b.writeUInt32LE(cb, 8);
  return b;
}

function fragment(nodes: Buffer[], nextStp = 0, nextCb = 0): Buffer {
  const f = Buffer.alloc(0x400);
  f.writeBigUInt64LE(0xa4567ab1f5f7f4c4n, 0);
  f.writeUInt32LE(0x10, 8); // FileNodeListID
  f.writeUInt32LE(0, 12); // seq
  let p = 16;
  for (const n of nodes) { n.copy(f, p); p += n.length; }
  // terminator
  f.writeUInt32LE((0x0ff | (4 << 10)) >>> 0, p);
  // nextFragment at end-20: stp u64 + cb u32
  const nf = nextStp === 0 && nextCb === 0 ? 0xffff_ffff_ffff_ffffn : BigInt(nextStp);
  f.writeBigUInt64LE(nf, 0x400 - 20);
  f.writeUInt32LE(nextCb, 0x400 - 12);
  f.writeBigUInt64LE(0x8bc215c38233ba4bn, 0x400 - 8);
  return f;
}

function buildSyntheticOne(): { buf: Buffer; dataOff: number } {
  const buf = Buffer.alloc(0x2000);
  guidBytes(FILE_TYPE_ONE).copy(buf, 0);

  const dataOff = 0x1800;
  buf.write("OBJDATA!", dataOff);

  // object group fragment @0x1400 with one 0x0A4 node -> data ref
  const declFnd = Buffer.concat([chunkRef(dataOff, 8), (() => { const b = Buffer.alloc(8); b.writeUInt32LE(42, 0); b.writeUInt32LE(0x20030, 4); return b; })()]);
  const groupFrag = fragment([fnode(0x0a4, declFnd, 1, 0, 0)]);
  groupFrag.copy(buf, 0x1400);

  // revision fragment @0x1000 with one 0x0B0 node -> group
  const revFrag = fragment([fnode(0x0b0, chunkRef(0x1400, 0x400), 2, 0, 0)]);
  revFrag.copy(buf, 0x1000);

  // manifest fragment @0xc00 with one 0x010 node -> revision
  const manFrag = fragment([fnode(0x010, chunkRef(0x1000, 0x400), 2, 0, 0)]);
  manFrag.copy(buf, 0xc00);

  // root fragment @0x400 with one 0x008 node -> manifest
  const rootFrag = fragment([fnode(0x008, Buffer.concat([chunkRef(0xc00, 0x400), Buffer.alloc(20)]), 2, 0, 0)]);
  rootFrag.copy(buf, 0x400);

  return { buf, dataOff };
}

test("fileTypeGuid reads the .one magic", () => {
  const { buf } = buildSyntheticOne();
  assert.equal(fileTypeGuid(buf), FILE_TYPE_ONE);
});

test("parseOneStore rejects non-onestore files", () => {
  assert.throws(() => parseOneStore(Buffer.alloc(2048)), OneStoreError);
});

test("readFragmentNodes parses nodes and stops at terminator", () => {
  const { buf } = buildSyntheticOne();
  const nodes = readFragmentNodes(buf, 0x400, 0x400);
  assert.equal(nodes.length, 1);
  assert.equal(nodes[0].id, 0x008);
  assert.equal(nodes[0].baseType, 2);
  assert.deepEqual(nodes[0].ref, { stp: 0xc00, cb: 0x400 });
});

test("collectObjects walks manifest → revision → group → declarations", () => {
  const { buf, dataOff } = buildSyntheticOne();
  const file = parseOneStore(buf);
  const objects = collectObjects(file);
  assert.equal(objects.size, 1);
  const obj = objects.get(42)!;
  assert.equal(obj.jcid, 0x20030);
  assert.deepEqual(obj.ref, { stp: dataOff, cb: 8 });
  assert.equal(buf.subarray(obj.ref.stp, obj.ref.stp + obj.ref.cb).toString(), "OBJDATA!");
});
