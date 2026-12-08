import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { convertSourceHtml, resolveConvertOutFile } from "../src/local-convert.ts";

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
