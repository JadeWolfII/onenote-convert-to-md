import { test } from "node:test";
import assert from "node:assert/strict";
import { extractImageSrcs, htmlToMd } from "../src/html-to-md.ts";

test("headings, paragraph and inline formatting", () => {
  const html = `<html><head><title>T</title></head><body>
    <h1>Title</h1>
    <p>Hello <b>world</b> and <i>moon</i> and <strong><em>both</em></strong></p>
  </body></html>`;
  assert.equal(htmlToMd(html), "# Title\n\nHello **world** and *moon* and ***both***");
});

test("CSS inline styles map to Markdown", () => {
  const html = `<div><span style="font-weight:bold">b</span> <span style="font-style:italic">i</span> <span style="text-decoration:underline">u</span> <span style="text-decoration:line-through">s</span></div>`;
  assert.equal(htmlToMd(html), "**b** *i* <u>u</u> ~~s~~");
});

test("unordered and nested lists", () => {
  const html = `<ul><li>a</li><li>b<ul><li>b1</li><li>b2</li></ul></li></ul>`;
  assert.equal(htmlToMd(html), "- a\n- b\n  - b1\n  - b2");
});

test("ordered list with start attribute", () => {
  const html = `<ol start="3"><li>x</li><li>y</li></ol>`;
  assert.equal(htmlToMd(html), "3. x\n4. y");
});

test("links", () => {
  const html = `<p>See <a href="https://example.com/page">the docs</a>.</p>`;
  assert.equal(htmlToMd(html), "See [the docs](https://example.com/page).");
});

test("images use the resolver and fall back to the original src", () => {
  const html = `<p><img src="https://graph.example/r1/content" alt="pic one"/> <img src="https://graph.example/r2/content" alt="pic two"/></p>`;
  const md = htmlToMd(html, {
    imageResolver: (src, alt) =>
      src.includes("r1") ? `![${alt}](attachments/pic.png)` : null,
  });
  assert.equal(md, "![pic one](attachments/pic.png) ![pic two](https://graph.example/r2/content)");
});

test("extractImageSrcs returns unique srcs", () => {
  const html = `<img src="a"/><div><img src="b"/></div><img src="a"/>`;
  assert.deepEqual(extractImageSrcs(html), ["a", "b"]);
});

test("table becomes a pipe table", () => {
  const html = `<table><tr><th>Name</th><th>Age</th></tr><tr><td>Al|ice</td><td>30</td></tr></table>`;
  assert.equal(
    htmlToMd(html),
    "| Name | Age |\n| --- | --- |\n| Al\\|ice | 30 |",
  );
});

test("blockquote, code block, inline code, hr, br", () => {
  const html = `<blockquote><p>quoted</p></blockquote><pre>let x = 1;\nlet y = 2;</pre><p>a<br/>b</p><p>use <code>npm test</code></p><hr/>`;
  const md = htmlToMd(html);
  assert.equal(
    md,
    "> quoted\n\n```\nlet x = 1;\nlet y = 2;\n```\n\na\nb\n\nuse `npm test`\n\n---",
  );
});

test("entities are decoded and markdown chars escaped", () => {
  const html = `<p>Fish &amp; Chips &lt;tag&gt; &#65;&#x42; 2 * 3 _x_ [y]</p>`;
  assert.equal(htmlToMd(html), "Fish & Chips <tag> AB 2 \\* 3 \\_x\\_ \\[y\\]");
});

test("script/style/head are dropped, unknown tags keep their text", () => {
  const html = `<html><head><style>p{color:red}</style><title>ignored</title></head><body><script>alert(1)</script><div>Hello <custom-tag>world</custom-tag></div></body></html>`;
  assert.equal(htmlToMd(html), "Hello world");
});

test("divs act as blocks and empty output is clean", () => {
  assert.equal(htmlToMd(`<div>one</div><div></div><div>two</div>`), "one\n\ntwo");
  assert.equal(htmlToMd(""), "");
  assert.equal(htmlToMd("<p>   </p>"), "");
});
