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

/**
 * Builds a minimal single-folder cabinet (MS-CAB) with the given entries.
 * comp: 0 = stored, 1 = MSZIP (independent deflate streams with "CK" prefix).
 */
function buildCab(entries: TestEntry[], comp: 0 | 1): Buffer {
  const filesHeaderSize = entries.reduce((n, e) => n + 16 + Buffer.byteLength(e.name) + 1, 0);
  const coffFiles = 36 + 8; // header + one folder entry
  const coffCabStart = coffFiles + filesHeaderSize;

  // split the concatenated entry data into CFDATA blocks of <= 32768 bytes
  const stream = Buffer.concat(entries.map((e) => e.data));
  const total = stream.length;
  const cfdata: Buffer[] = [];
  for (let o = 0; o < stream.length; o += 0x8000) {
    const raw = stream.subarray(o, Math.min(o + 0x8000, stream.length));
    if (comp === 0) {
      const h = Buffer.alloc(8);
      h.writeUInt32LE(0, 0); // csum (not verified)
      h.writeUInt16LE(raw.length, 4);
      h.writeUInt16LE(raw.length, 6);
      cfdata.push(Buffer.concat([h, raw]));
    } else {
      const z = deflateRawSync(raw);
      const h = Buffer.alloc(8);
      h.writeUInt16LE(2 + z.length, 4);
      h.writeUInt16LE(raw.length, 6);
      cfdata.push(Buffer.concat([h, Buffer.from("CK"), z]));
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
  folder.writeUInt16LE(comp, 6); // typeCompress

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

const sample = (name: string, data: Buffer) => ({ name, data });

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

// --- real .onepkg sample (present only in a dev checkout) ------------------

const SAMPLE_DIR = path.resolve(import.meta.dirname, "..", "knowledge", "temp", "local_test_data");
const SAMPLE_PKG = path.join(SAMPLE_DIR, "knowledge base.onepkg");
const hasSample = fs.existsSync(SAMPLE_PKG);

test("real .onepkg: LZX extraction yields parseable .one sections", { skip: !hasSample }, async () => {
  const buf = fs.readFileSync(SAMPLE_PKG);
  const entries = extractCab(buf);
  const oneEntries = entries.filter((e) => e.name.toLowerCase().endsWith(".one"));
  assert.equal(oneEntries.length, 19); // 20 entries minus Open Notebook.onetoc2
  // every extracted section must parse as an MS-ONESTORE revision store
  const { parseOneStoreFile } = await import("../src/local/one-store.ts");
  const { buildSection } = await import("../src/local/one-doc.ts");
  let pages = 0;
  for (const e of oneEntries) {
    const section = buildSection(parseOneStoreFile(e.data), path.basename(e.name, ".one"));
    pages += section.pages.length;
  }
  assert.equal(pages, 181); // same page count as the loose .one backup of the same notebook
});

test("real .onepkg: convertOnepkgFile converts the whole notebook", { skip: !hasSample }, async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "onepkg-out-"));
  const result = await convertOnepkgFile(SAMPLE_PKG, { outDir });
  assert.equal(result.files, 19);
  assert.equal(result.pages, 181);
  assert.equal(result.images, 126);
  assert.equal(result.attachments, 26);
  assert.ok(fs.existsSync(path.join(result.dir, "MOPS", "Training.md")));
});
