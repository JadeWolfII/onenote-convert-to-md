// Regression tests for the 2026-12-13 security hardening — the journal entry
// for that date has the per-alert detail.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { renderOnePage } from "../src/local/one-md.ts";
import type { Page } from "../src/local/one-model.ts";
import { GraphClient } from "../src/graph/client.ts";
import { assertPublicHttpUrl, isGraphResourceUrl } from "../src/resource-url.ts";
import { CabError, extractCabFolder } from "../src/local/cab.ts";
import { LzxDecoder, LzxError } from "../src/local/lzx.ts";
import { escapeMd } from "../src/html-to-md/text.ts";
import { htmlToMd } from "../src/html-to-md.ts";

// --- asset names from external files stay inside the asset dirs -------------

test("asset filenames from external files stay inside _images/_attachments", () => {
  const page: Page = {
    title: "Evil",
    level: 1,
    created: null,
    modified: null,
    author: null,
    warnings: [],
    elements: [
      { kind: "image", data: Buffer.from([1]), extension: ".png", filename: "../../../etc/evil", altText: "x" },
      { kind: "outline", items: [{ content: [{ kind: "attachment", data: Buffer.from([2]), filename: "..\\..\\win.exe" }], children: [], listMarker: null, tags: [] }] },
    ],
  };
  const { assets } = renderOnePage(page, { imageDir: "_images", attachmentDir: "_attachments", pageBase: "P", frontmatter: false });
  assert.equal(assets.length, 2);
  for (const a of assets) {
    const parts = a.relativePath.split("/");
    assert.ok(!parts.includes(".."), `unsafe path component in ${a.relativePath}`);
    assert.ok(!a.relativePath.includes("\\"), `backslash in ${a.relativePath}`);
    assert.ok(a.relativePath.startsWith("_images/") || a.relativePath.startsWith("_attachments/"), a.relativePath);
  }
});

// --- credentials only to the exact Graph host -------------------------------

test("isGraphResourceUrl accepts only https://graph.microsoft.com", () => {
  assert.ok(isGraphResourceUrl("https://graph.microsoft.com/v1.0/me"));
  assert.ok(!isGraphResourceUrl("https://graph.microsoft.com.evil.com/x"));
  assert.ok(!isGraphResourceUrl("https://evil.com/?next=graph.microsoft.com"));
  assert.ok(!isGraphResourceUrl("http://graph.microsoft.com/v1.0/me"));
  assert.ok(!isGraphResourceUrl("not a url"));
});

test("fetchResource refuses non-Graph URLs without requesting a token", async () => {
  let tokenUsed = false;
  const client = new GraphClient(async () => {
    tokenUsed = true;
    return "secret-token";
  }, { retryBaseMs: 1 });
  await assert.rejects(
    () => client.fetchResource("https://graph.microsoft.com.evil.com/steal"),
    /non-Graph/,
  );
  assert.equal(tokenUsed, false, "token must not be requested for a non-Graph URL");
});

// --- resource fetches only to public http(s) hosts ---------------------------

test("assertPublicHttpUrl accepts only public http(s) URLs", () => {
  const bad = [
    "http://169.254.169.254/latest/meta-data/",
    "http://127.0.0.1:8080/",
    "http://10.1.2.3/",
    "http://172.16.0.1/",
    "http://192.168.1.1/",
    "http://[::1]/",
    "http://[fc00::1]/",
    "http://metadata.google.internal/",
    "http://printer.local/",
    "http://localhost/",
    "ftp://example.com/x",
    "not a url",
  ];
  for (const u of bad) assert.throws(() => assertPublicHttpUrl(u), (e: unknown) => e instanceof Error, u);
  assert.doesNotThrow(() => assertPublicHttpUrl("https://example.com/a.png"));
  assert.doesNotThrow(() => assertPublicHttpUrl("http://203.0.113.7/doc.pdf")); // public IP literal is fine
});

// --- decompressed-size safety cap ----------------------------------------------

test("extractCabFolder enforces the uncompressed-size cap", () => {
  const mkCfdata = (n: number) => {
    const h = Buffer.alloc(8);
    h.writeUInt16LE(n, 4); // cbData
    h.writeUInt16LE(n, 6); // cbUncomp
    return Buffer.concat([h, Buffer.alloc(n)]);
  };
  const buf = Buffer.concat([mkCfdata(0x8000), mkCfdata(0x8000)]);
  const folder = { coffCabStart: 0, cfdataCount: 2, comptype: 0, compdata: 0 };
  // default cap: 2x32KiB stored blocks decode fine
  assert.equal(extractCabFolder(buf, folder).length, 0x10000);
  // a small explicit cap must trip before decoding the second block
  assert.throws(() => extractCabFolder(buf, folder, 0, 100), (e: unknown) => e instanceof CabError && /safety limit/.test(String(e)));
});

// --- output stays inert: escaped text, sanitized web pastes --------------------

test("escapeMd escapes angle brackets", () => {
  assert.equal(escapeMd("<b>x</b>"), "\\<b\\>x\\</b\\>");
});

test("web-paste output has no event handlers, script URLs, or iframes", () => {
  const html =
    `<div><img src="x" onerror='alert(1)'>` +
    `<a href='javascript:evil()'>c</a>` +
    `<a href=javascript:evil2()>c2</a>` +
    `<iframe src="//evil"></iframe>` +
    `<svg onload=alert(2)></svg>` +
    `<cite>From &lt;<a href="https://example.com">https://example.com</a>&gt;</cite></div>`;
  const md = htmlToMd(html);
  assert.doesNotMatch(md, /onerror|onload|javascript:|iframe/i, md);
});

// --- LZX decoder always terminates ---------------------------------------------

test("decodeCfdata throws instead of looping when no progress is possible", () => {
  const d = new LzxDecoder(18);
  // paused mid-block (ST_COPY_UNCOMP2, state 9) with a pending padding byte
  // and no input left
  (d as unknown as { state: number }).state = 9;
  (d as unknown as { uncompPad: number }).uncompPad = 1;
  assert.throws(() => d.decodeCfdata(new Uint8Array(0), 10, 0), (e: unknown) => e instanceof LzxError && /no progress/.test(String(e)));
});
