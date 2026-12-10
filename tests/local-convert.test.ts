import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { convertSourceHtml, resolveConvertOutFile } from "../src/local-convert.ts";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const tempDir = () => fs.mkdtemp(path.join(repoRoot, "knowledge/temp/local-convert-test-"));

// minimal PNG (magic bytes are all detectExtension needs)
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const PDF = Buffer.from("%PDF-1.4 fake");

// Fixture calibrated against @vscode/vscode-languagedetection 1.0.23
// (top-1 confidence measured 2026-12-04: py 0.28, sql 0.27, prose ≤ 0.05).
const PYTHON = [
  "import pandas as pd",
  "",
  "def load_orders(path):",
  '    df = pd.read_csv(path)',
  '    df["total"] = df["price"] * df["qty"]',
  '    return df.groupby("customer").sum()',
  "",
  'if __name__ == "__main__":',
  '    print(load_orders("orders.csv"))',
].join("\n");

const MONO = (inner: string) =>
  `<div><span style="font-family:Consolas;">${inner.replace(/\n/g, "<br>")}</span></div>`;

test("converts stored page HTML: title + frontmatter + body", async () => {
  const html = `<div><p>Hello <b>world</b>.</p><p data-tag="work">Second para.</p></div>`;
  const md = await convertSourceHtml(html, { title: "My note" });
  assert.match(md, /^---\ntitle: "My note"\ntags: \["work"\]\n---\n\n/);
  assert.match(md, /# My note\n\nHello \*\*world\*\*\.\nSecond para\./);
});

test("frontmatter can be disabled; existing H1 wins over the file-name title", async () => {
  const md = await convertSourceHtml(`<h1>Real heading</h1><p>body</p>`, {
    title: "file name",
    frontmatter: false,
  });
  assert.equal(md, "# Real heading\n\nbody");
});

test("images and onenote: links keep original src/href (no Graph access)", async () => {
  const html = `<div><p><img src="https://graph.example/resources/r1/content" alt="chart"/></p>` +
    `<p><a href="onenote:#page-id={ABC}">other page</a></p></div>`;
  const md = await convertSourceHtml(html, { title: "t", frontmatter: false });
  assert.match(md, /!\[chart\]\(https:\/\/graph\.example\/resources\/r1\/content\)/);
  assert.match(md, /\[other page\]\(onenote:#page-id=\{ABC\}\)/);
});

test("monospace code block gets a language tag (default scope)", async () => {
  const md = await convertSourceHtml(MONO(PYTHON), { title: "code note", codeLanguageConfidence: 0.2 });
  assert.match(md, /```python\n/);
  assert.match(md, /def load_orders\(path\):/);
});

test("code-language-detection off leaves the fence bare", async () => {
  const md = await convertSourceHtml(MONO(PYTHON), {
    title: "code note",
    codeLanguageDetection: "off",
  });
  assert.match(md, /```\n/);
  assert.doesNotMatch(md, /```python/);
});

test("convert downloads http(s) images/attachments into _images/_attachments and rewrites links", async (t) => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const graphImg = "https://graph.microsoft.com/v1.0/me/onenote/resources/r1/$value";
  const webImg = "https://cdn.example.com/pic.png";
  const webObj = "https://files.example.com/report.pdf";
  const html =
    `<div><p><img src="${graphImg}" alt="chart"/> <img src="${webImg}" alt="web"/> <img src="onenote:#img" alt="internal"/></p>` +
    `<p>See <object data-attachment="report.pdf" type="application/pdf" data="${webObj}"/></p></div>`;
  const fetched: string[] = [];
  const warnings: string[] = [];
  const md = await convertSourceHtml(html, {
    title: "My note",
    frontmatter: false,
    pageDir: dir,
    pageBase: "My note",
    fetchResource: async (url) => {
      fetched.push(url);
      if (!/^https?:\/\//.test(url)) throw new Error(`cannot download non-http(s) reference: ${url}`);
      if (url === webObj) return { data: PDF, contentType: "application/pdf" };
      return { data: PNG, contentType: "application/octet-stream" };
    },
    log: (m) => warnings.push(m),
  });
  // both http images + the attachment downloaded and rewritten
  assert.ok(fetched.includes(graphImg) && fetched.includes(webImg) && fetched.includes(webObj));
  // the onenote: img cannot be downloaded — warning, original src kept
  assert.ok(warnings.some((w) => w.includes("could not download image onenote:#img")));
  const imgFiles = await fs.readdir(path.join(dir, "_images"));
  assert.deepEqual(imgFiles.sort(), ["My note_1.png", "My note_2.png"]);
  assert.match(md, /!\[chart\]\(_images\/My%20note_1\.png\)/);
  assert.match(md, /!\[web\]\(_images\/My%20note_2\.png\)/);
  assert.match(md, /!\[internal\]\(onenote:#img\)/);
  // attachment downloaded under its original name + hoisted section
  assert.deepEqual(await fs.readdir(path.join(dir, "_attachments")), ["report.pdf"]);
  assert.match(md, /\[report\.pdf\]\(#attachments\)/);
  assert.match(md, /## Attachments\n\n- \[report\.pdf\]\(_attachments\/report\.pdf\)/);
});

test("convert downloadResources:false keeps original src/href even with a fetcher", async (t) => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const src = "https://graph.microsoft.com/v1.0/me/onenote/resources/r1/$value";
  const md = await convertSourceHtml(`<div><p><img src="${src}" alt="c"/></p></div>`, {
    title: "t",
    frontmatter: false,
    pageDir: dir,
    downloadResources: false,
    fetchResource: async () => ({ data: PNG, contentType: "image/png" }),
  });
  assert.ok(md.includes(`![c](${src})`), `original src kept:\n${md}`);
  await assert.rejects(fs.readdir(path.join(dir, "_images")), "no _images dir written");
});

test("convert keeps original src on download failure (warns)", async (t) => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const src = "https://graph.example/resources/r9/content";
  const warnings: string[] = [];
  const md = await convertSourceHtml(`<div><p><img src="${src}" alt="c"/></p></div>`, {
    title: "t",
    frontmatter: false,
    pageDir: dir,
    fetchResource: async () => {
      throw new Error("no client id");
    },
    log: (m) => warnings.push(m),
  });
  assert.match(md, /!\[c\]\(https:\/\/graph\.example\/resources\/r9\/content\)/);
  assert.ok(warnings.some((w) => w.includes("could not download image") && w.includes("no client id")));
});

test("resolveConvertOutFile precedence: --out > outToSourceParent > default", () => {
  const src = "export/Work/Proj/_source/My page.html";
  // explicit --out: .md file, or directory receiving <base>.md
  assert.equal(resolveConvertOutFile(src, "out/x.md", false), "out/x.md");
  assert.equal(resolveConvertOutFile(src, "out/dir", false), path.join("out/dir", "My page.md"));
  // toggle: parent of the source file's folder (next to _source/)
  assert.equal(resolveConvertOutFile(src, undefined, true), path.join("export/Work/Proj", "My page.md"));
  // toggle beats outDir — emulated by passing undefined as outArg (cli does this)
  // default: next to the source file
  assert.equal(resolveConvertOutFile(src, undefined, false), path.join("export/Work/Proj/_source", "My page.md"));
});
