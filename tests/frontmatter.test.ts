import { test } from "node:test";
import assert from "node:assert/strict";
import { frontmatterBlock, parseFrontmatter, yamlQuote } from "../src/frontmatter.ts";

test("yamlQuote escapes quotes, backslashes and folds newlines", () => {
  assert.equal(yamlQuote('Say "hi" \\ ok'), '"Say \\"hi\\" \\\\ ok"');
  assert.equal(yamlQuote("a\nb"), '"a b"');
});

test("frontmatterBlock emits managed keys, then imported extras (managed win)", () => {
  const page = {
    id: "p-1",
    title: 'My "page"',
    createdDateTime: "2024-01-02T03:04:05Z",
    lastModifiedDateTime: "2024-06-07T08:09:10Z",
  };
  const imported = new Map([
    ["title", '"Old title"'], // managed → recomputed
    ["status", "done"],
    ["priority", "3"],
  ]);
  const block = frontmatterBlock(page, ["important"], imported);
  assert.equal(
    block,
    '---\n' +
      'title: "My \\"page\\""\n' +
      'created: "2024-01-02T03:04:05Z"\n' +
      'modified: "2024-06-07T08:09:10Z"\n' +
      'tags: ["important"]\n' +
      "status: done\n" +
      "priority: 3\n" +
      "---",
  );
});

test("parseFrontmatter reads a leading --- block into raw key/value pairs", () => {
  const md = '---\ntitle: "Work"\ncreated: "2024-01-01T00:00:00Z"\ntags: ["a", "b"]\nstatus: done\n---\n\n# Body\n';
  assert.deepEqual(
    [...parseFrontmatter(md)],
    [
      ["title", '"Work"'],
      ["created", '"2024-01-01T00:00:00Z"'],
      ["tags", '["a", "b"]'],
      ["status", "done"],
    ],
  );
  assert.deepEqual([...parseFrontmatter("# No frontmatter\n\nbody")], []);
  assert.deepEqual([...parseFrontmatter("---\nnot closed\n")], []);
});

test("parseFrontmatter + frontmatterBlock round-trip preserves extra properties", () => {
  const original = '---\ntitle: "Old"\nstatus: done\n---\n\nold body\n';
  const imported = parseFrontmatter(original);
  const block = frontmatterBlock({ id: "p-1", title: "New" }, [], imported);
  assert.ok(block.includes('title: "New"'));
  assert.ok(block.includes("status: done"));
  assert.ok(!block.includes('"Old"'));
});
