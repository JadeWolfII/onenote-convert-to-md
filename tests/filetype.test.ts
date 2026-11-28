import { test } from "node:test";
import assert from "node:assert/strict";
import { detectExtension, extFromUrl, isImageExtension } from "../src/filetype.ts";

const URL = "https://graph.example/onenote/resources/r1/content";

test("magic bytes win over a lying content type (the .bin bug)", () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(detectExtension(png, "application/octet-stream", URL), ".png");
  assert.equal(detectExtension(png, "image/png", URL), ".png");
  assert.equal(detectExtension(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), null, URL), ".jpg");
  assert.equal(detectExtension(Buffer.from("GIF89a...."), null, URL), ".gif");
  assert.equal(
    detectExtension(Buffer.from("RIFF....WEBPVP8 "), null, URL),
    ".webp",
  );
  assert.equal(detectExtension(Buffer.from("BMxxxx"), null, URL), ".bmp");
  assert.equal(detectExtension(Buffer.from("%PDF-1.7 ..."), "application/octet-stream", URL), ".pdf");
  assert.equal(
    detectExtension(Buffer.from("<?xml version=\"1.0\"?><svg xmlns=\"...\"></svg>"), null, URL),
    ".svg",
  );
});

test("zip containers prefer a specific content type, else .zip", () => {
  const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]);
  assert.equal(detectExtension(zip, null, URL), ".zip");
  assert.equal(
    detectExtension(
      zip,
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      URL,
    ),
    ".docx",
  );
});

test("json is sniffed from parseable text or the content type", () => {
  assert.equal(detectExtension(Buffer.from('{"a": 1}'), "application/octet-stream", URL), ".json");
  assert.equal(detectExtension(Buffer.from("[1, 2]"), null, URL), ".json");
  assert.equal(detectExtension(Buffer.from("hello"), "application/json", URL), ".json");
  assert.equal(detectExtension(Buffer.from("{not json"), null, URL), ".bin");
});

test("falls back to content type, then URL extension, then .bin", () => {
  assert.equal(detectExtension(Buffer.from("hello"), "text/csv; charset=utf-8", URL), ".csv");
  assert.equal(
    detectExtension(Buffer.from("hello"), null, "https://x.example/download/data.dat"),
    ".dat",
  );
  assert.equal(detectExtension(Buffer.from("hello"), null, URL), ".bin");
});

test("extFromUrl and isImageExtension", () => {
  assert.equal(extFromUrl("https://x.example/a/b.PDF"), ".pdf");
  assert.equal(extFromUrl("https://x.example/a/b"), null);
  assert.equal(extFromUrl("not a url"), null);
  assert.ok(isImageExtension(".PNG"));
  assert.ok(!isImageExtension(".pdf"));
});
