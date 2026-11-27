import { test } from "node:test";
import assert from "node:assert/strict";
import { sanitizeFilename, uniqueName } from "../src/sanitize.ts";

test("illegal characters are removed", () => {
  assert.equal(sanitizeFilename('a/b\\c:d*e?f"g<h>i|j'), "abcdefghij");
});

test("whitespace collapses and dots trim", () => {
  assert.equal(sanitizeFilename("  My   Notes  "), "My Notes");
  assert.equal(sanitizeFilename("...draft..."), "draft");
});

test("empty or all-illegal names fall back to Untitled", () => {
  assert.equal(sanitizeFilename(""), "Untitled");
  assert.equal(sanitizeFilename("???"), "Untitled");
  assert.equal(sanitizeFilename("   "), "Untitled");
});

test("uniqueName dedupes with numeric suffixes", () => {
  const used = new Set<string>();
  assert.equal(uniqueName(used, "Page"), "Page");
  assert.equal(uniqueName(used, "Page"), "Page-2");
  assert.equal(uniqueName(used, "Page"), "Page-3");
  assert.equal(uniqueName(used, "Other"), "Other");
});
