import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Buffer } from "node:buffer";
import { decodePropertySet, EMPTY_PROPERTY_SET, Prop, PropertySet, PropertyType } from "../src/local/one-propset.ts";
import { CompactID, ExtendedGUID, Reader, type ObjectEntry } from "../src/local/one-store.ts";
import { buildRuns, cleanText, listMarkerFromFormat, mergeRuns, splitRuns } from "../src/local/one-doc.ts";
import { escapeText, renderOnePage, renderParagraphLines } from "../src/local/one-md.ts";
import { parseOneStoreFile } from "../src/local/one-store.ts";
import { buildSection } from "../src/local/one-doc.ts";
import type { Page } from "../src/local/one-model.ts";

// --- helpers ---------------------------------------------------------------

function entryWithPropSet(data: Buffer): ObjectEntry {
  return {
    oid: new ExtendedGUID("00000000-0000-0000-0000-000000000001", 1),
    jcid: 0x20000,
    ref: { stp: 0, cb: data.length },
    idTable: new Map(),
    fileDataReference: null,
    extension: null,
  };
}

/** Builds an ObjectSpaceObjectPropSet chunk: OIDs header (count=0, no OSIDs) + property set. */
function propSetChunk(prids: number[], rgData: Buffer): Buffer {
  const header = Buffer.alloc(4);
  header.writeUInt32LE(0x80000000, 0); // Count=0, A=0, B=1 (OsidStreamNotPresent)
  const ps = Buffer.alloc(2 + prids.length * 4 + rgData.length);
  ps.writeUInt16LE(prids.length, 0);
  prids.forEach((p, i) => ps.writeUInt32LE(p >>> 0, 2 + i * 4));
  rgData.copy(ps, 2 + prids.length * 4);
  return Buffer.concat([header, ps]);
}

function utf16(s: string): Buffer {
  return Buffer.from(s, "utf16le");
}

// --- property set decoding ---------------------------------------------------

test("decodePropertySet reads typed values from rgData in order", () => {
  // prids: bool (bit31 of raw), four-bytes, string (len + utf16)
  const boolRaw = Prop.BOLD; // type 0x2 in low bits already; set bool bit 31
  const rawBool = (boolRaw | 0x80000000) >>> 0;
  const rgData = Buffer.concat([Buffer.from([0x2a, 0, 0, 0]), (() => { const b = Buffer.alloc(4 + 6); b.writeUInt32LE(6, 0); utf16("hi!").copy(b, 4); return b; })()]);
  // Prop ids already include type bits; build raw for four-bytes: type 0x5 << 26 | id
  const fourBytes = ((0x5 << 26) | 0x1c02) >>> 0;
  const prids = [rawBool, fourBytes, Prop.CACHED_TITLE_STRING >>> 0];
  const chunk = propSetChunk([rawBool, fourBytes, Prop.CACHED_TITLE_STRING], rgData);
  const ps = decodePropertySet(chunk, entryWithPropSet(chunk));
  assert.equal(ps.flag(Prop.BOLD), true);
  assert.equal(ps.uint(fourBytes & 0x7fffffff), 0x2a);
  assert.equal(ps.text(Prop.CACHED_TITLE_STRING), "hi!");
});

test("decodePropertySet resolves object-id properties from the OIDs stream", () => {
  // OIDs header with count=1 + one CompactID (n=7, guidIndex=3), id table maps 3 → guid
  const idTable = new Map([[3, "11111111-2222-3333-4444-555555555555"]]);
  const header = Buffer.alloc(4 + 4);
  header.writeUInt32LE((1 | 0x80000000) >>> 0, 0); // count=1, B=1
  const cid = Buffer.alloc(4);
  cid.writeUInt32LE((3 << 8) | 7, 0);
  header.set(cid, 4);
  // property: type 0x8 (OBJECT_ID) | id 0x1c20 → consumes one CompactID
  const raw = ((0x8 << 26) | 0x1c20) >>> 0;
  const psBody = Buffer.alloc(2 + 4);
  psBody.writeUInt16LE(1, 0);
  psBody.writeUInt32LE(raw, 2);
  const chunk = Buffer.concat([header, psBody]);
  const entry = entryWithPropSet(chunk);
  entry.idTable = idTable;
  const ps = decodePropertySet(chunk, entry);
  const ids = ps.ids(raw & 0x7fffffff);
  assert.equal(ids.length, 1);
  assert.equal(ids[0].guid, "11111111-2222-3333-4444-555555555555");
  assert.equal(ids[0].n, 7);
});

test("decodePropertySet returns empty set for objects without a chunk ref", () => {
  const entry = entryWithPropSet(Buffer.alloc(0));
  entry.ref = null;
  assert.equal(decodePropertySet(Buffer.alloc(0), entry), EMPTY_PROPERTY_SET);
});

// --- text runs ---------------------------------------------------------------

test("splitRuns splits text at run boundaries, last run to the end", () => {
  assert.deepEqual(splitRuns("abcdef", [2, 4]), [[0, 2], [2, 4], [4, 6]]);
});

test("buildRuns applies styles and converts HYPERLINK field codes", () => {
  const text = '\ufddfHYPERLINK "https://example.com"\u200bclick here';
  const spans = splitRuns(text, [text.length]);
  const bold = new PropertySet(new Map([[Prop.BOLD, true]]));
  const linkStyle = new PropertySet(new Map([[Prop.HYPERLINK, true]]));
  const plain = EMPTY_PROPERTY_SET;
  // field code is its own span, link text in the next span flagged HYPERLINK
  const styles = [plain, linkStyle];
  const runs = buildRuns(text, splitRuns(text, [20]), styles);
  const link = runs.find((r) => r.hyperlink);
  assert.ok(link, "expected a run with hyperlink");
  assert.equal(link!.hyperlink, "https://example.com");
  assert.ok(!link!.text.includes("HYPERLINK"));
});

test("mergeRuns merges adjacent runs with identical format", () => {
  const a = { text: "ab", bold: true, italic: false, underline: false, strikethrough: false, superscript: false, subscript: false, hyperlink: null };
  const b = { ...a, text: "cd" };
  const c = { ...a, text: "ef", bold: false };
  assert.equal(mergeRuns([a, b, c]).length, 2);
  assert.equal(mergeRuns([a, b])[0].text, "abcd");
});

test("cleanText strips NULs and object-replacement chars, converts soft breaks", () => {
  assert.equal(cleanText("a\x00b\ufffc\x0bc"), "ab\nc");
});

test("listMarkerFromFormat detects ordered vs bullet", () => {
  assert.equal(listMarkerFromFormat("\ufffd. ").ordered, true);
  assert.equal(listMarkerFromFormat("1. ").ordered, true);
  assert.equal(listMarkerFromFormat("\u2022 ").ordered, false);
});

// --- markdown rendering --------------------------------------------------------

test("renderParagraphLines escapes line-start symbols and keeps hard breaks", () => {
  const p = { kind: "paragraph" as const, runs: [{ text: "# not a heading\n- not a list", bold: false, italic: false, underline: false, strikethrough: false, superscript: false, subscript: false, hyperlink: null }], style: null };
  const lines = renderParagraphLines(p);
  assert.equal(lines[0], "\\# not a heading\\");
  assert.equal(lines[1], "\\- not a list");
});

test("escapeText escapes markdown chars but leaves URLs alone", () => {
  assert.equal(escapeText("a_b https://x.y/z"), "a\\_b https://x.y/z");
});

test("renderOnePage emits frontmatter, title and assets", () => {
  const page: Page = {
    title: "Test page",
    level: 1,
    created: new Date("2024-01-02T03:04:05Z"),
    modified: null,
    author: null,
    warnings: [],
    elements: [
      { kind: "outline", items: [{ content: [{ kind: "paragraph", runs: [{ text: "hello **world**", bold: false, italic: false, underline: false, strikethrough: false, superscript: false, subscript: false, hyperlink: null }], style: null }], children: [], listMarker: null, tags: [] }] },
      { kind: "image", data: Buffer.from([1, 2, 3]), extension: ".png", filename: "pic.png", altText: "a pic" },
      { kind: "outline", items: [{ content: [{ kind: "attachment", data: Buffer.from([9]), filename: "doc.pdf" }], children: [], listMarker: null, tags: [] }] },
    ],
  };
  const { markdown, assets } = renderOnePage(page, { imageDir: "_images", attachmentDir: "_attachments", pageBase: "Test page", frontmatter: true });
  assert.match(markdown, /^---\ntitle: "Test page"\ncreated: "2024-01-02T03:04:05\.000Z"\n---/);
  assert.match(markdown, /# Test page/);
  assert.ok(markdown.includes("hello \\*\\*world\\*\\*"), "escaped asterisks: " + markdown);
  assert.match(markdown, /!\[a pic\]\(<_images\/Test page_pic\.png>\)/);
  assert.match(markdown, /\[doc\.pdf\]\(#attachments\)/); // inline cross-link
  assert.match(markdown, /## Attachments\n\n- \[doc\.pdf\]\(<_attachments\/Test page_doc\.pdf>\)/); // hoisted section
  assert.equal(assets.length, 2);
  assert.deepEqual([...assets[1].data], [9]);
});

// --- integration on the real sample (skipped when the gitignored sample is absent) ---

const SAMPLE_DIR = path.join("knowledge", "temp", "local_test_data", "Knowledge base");
const SAMPLE = path.join(SAMPLE_DIR, "SSRS.one");
const hasSample = fs.existsSync(SAMPLE);

test("real SSRS.one parses into a section with pages", { skip: !hasSample }, () => {
  const store = parseOneStoreFile(fs.readFileSync(SAMPLE));
  const section = buildSection(store, "SSRS");
  assert.ok(section.pages.length >= 30, `expected >=30 pages, got ${section.pages.length}`);
  const titles = section.pages.map((p) => p.title);
  assert.ok(titles.includes("Dynamic column width"));
  const page = section.pages.find((p) => p.title === "Dynamic column width")!;
  assert.ok(page.elements.length > 0, "page has content elements");
  const allText = JSON.stringify(page.elements);
  assert.ok(allText.includes("row group"), "page text content present");
});

test("collectors: a single .one file is found by collectOneFiles, rejected by collectMhtFiles", async () => {
  const { collectOneFiles } = await import("../src/local/one.ts");
  const { collectMhtFiles } = await import("../src/local/mht.ts");
  if (!hasSample) return; // needs a real file on disk
  const dir = path.dirname(SAMPLE);
  assert.deepEqual(await collectOneFiles(SAMPLE), [SAMPLE]);
  await assert.rejects(() => collectMhtFiles(SAMPLE), /unsupported file type/);
  // a folder yields the .one files and no throw from either collector
  const fromDir = await collectOneFiles(dir);
  assert.ok(fromDir.some((f) => f.endsWith("SSRS.one")));
  assert.deepEqual(await collectMhtFiles(dir), []);
});
