import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeMdPath, extractAttachmentLinks, extractImageSrcs, htmlToMd } from "../src/html-to-md.ts";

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

test("nested lists with OneNote-style whitespace between tags stay nested", () => {
  const html = `<ul>\r\n<li><p>parent</p>\r\n<ul>\r\n<li>child1</li>\r\n<li>child2</li>\r\n</ul></li>\r\n<li>top</li>\r\n</ul>`;
  assert.equal(htmlToMd(html), "- parent\n  - child1\n  - child2\n- top");
});

test("three levels of nesting indent recursively", () => {
  const html = `<ul><li>a<ul><li>b<ul><li>c</li><li>d</li></ul></li></ul></li></ul>`;
  assert.equal(htmlToMd(html), "- a\n  - b\n    - c\n    - d");
});

test("ordered list with start attribute", () => {
  const html = `<ol start="3"><li>x</li><li>y</li></ol>`;
  assert.equal(htmlToMd(html), "3. x\n4. y");
});

test("links", () => {
  const html = `<p>See <a href="https://example.com/page">the docs</a>.</p>`;
  assert.equal(htmlToMd(html), "See [the docs](https://example.com/page).");
});

test("OCR alt text (\"Machine generated alternative text\") is dropped", () => {
  const ocr = `Machine generated alternative text: company pc (2FR) ompany METSABOARD ...`;
  const html = `<p><img src="https://graph.example/r1/content" alt="${ocr}"/> <img src="https://graph.example/r2/content" alt="real caption"/></p>`;
  const md = htmlToMd(html, {
    imageResolver: (src, alt) => `![${alt}](_images/x.png)`,
  });
  assert.equal(md, "![](_images/x.png) ![real caption](_images/x.png)");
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

test("links use the resolver and fall back to the original href", () => {
  const html = `<p><a href="https://graph.example/onenote/resources/r1/content">report.pdf</a> and <a href="https://example.com">web</a></p>`;
  const md = htmlToMd(html, {
    linkResolver: (href, text) =>
      href.includes("/resources/") ? `[${text}](_attachments/report.pdf)` : null,
  });
  assert.equal(md, "[report.pdf](_attachments/report.pdf) and [web](https://example.com)");
});

test("encodeMdPath percent-encodes link targets but keeps slashes", () => {
  assert.equal(encodeMdPath("_images/Plex problem_1.png"), "_images/Plex%20problem_1.png");
  assert.equal(
    encodeMdPath("_attachments/report (final)#2.pdf"),
    "_attachments/report%20%28final%29%232.pdf",
  );
  assert.equal(encodeMdPath("_images/plain_1.png"), "_images/plain_1.png");
});

test("object attachments render as links via the resolver", () => {
  const html = `<p>Files: <object data-attachment="stocks.txt" type="text/plain" data="https://graph.example/onenote/resources/r9/$value"/> and <object data-attachment="other.bin" data="https://example.com/x"/></p>`;
  const md = htmlToMd(html, {
    linkResolver: (href, text) =>
      href.includes("/resources/") ? `[${text}](_attachments/${text})` : null,
  });
  assert.equal(
    md,
    "Files: [stocks.txt](_attachments/stocks.txt) and [other.bin](https://example.com/x)",
  );
});

test("attachmentResolver hoists attachments to a trailing section, inline keeps a cross-link", () => {
  const html = `<p>See <object data-attachment="a.txt" data="https://graph.example/onenote/resources/r1/$value"/> and <a href="https://graph.example/onenote/resources/r2/content">b.pdf</a>.</p><p><object data-attachment="a.txt" data="https://graph.example/onenote/resources/r1/$value"/></p><p><a href="https://example.com">web</a></p>`;
  const md = htmlToMd(html, {
    attachmentResolver: (href) =>
      href.includes("r1")
        ? "_attachments/a.txt"
        : href.includes("r2")
          ? "_attachments/b.pdf"
          : null,
  });
  // the paragraph containing only the repeated attachment is dropped —
  // the Attachments section already lists it
  assert.equal(
    md,
    "See [a.txt](#attachments) and [b.pdf](#attachments).\n\n[web](https://example.com)\n\n## Attachments\n\n- [a.txt](_attachments/a.txt)\n- [b.pdf](_attachments/b.pdf)",
  );
});

test("paragraph with only an attachment and no text is dropped", () => {
  const html = `<p>text</p><p><object data-attachment="a.txt" data="https://graph.example/onenote/resources/r1/$value"/></p>`;
  const md = htmlToMd(html, {
    attachmentResolver: (href) => (href.includes("r1") ? "_attachments/a.txt" : null),
  });
  assert.equal(md, "text\n\n## Attachments\n\n- [a.txt](_attachments/a.txt)");
});

test("OneNote to-do items (data-tag) become Markdown task list items", () => {
  const html = `<div style="position:absolute;top:1px"><p data-tag="to-do">Buy milk</p><p data-tag="to-do:completed">Done thing</p><p>normal para</p></div>`;
  assert.equal(htmlToMd(html), "- [ ] Buy milk\n- [x] Done thing\n\nnormal para");
  const inList = `<ul><li data-tag="to-do:completed"><p>done</p></li><li><p>plain</p></li></ul>`;
  assert.equal(htmlToMd(inList), "- [x] done\n- plain");
});

test("nested to-do items indent by 4 spaces, not the 6-wide task marker", () => {
  // a 6-space indent under `- [ ] ` is an indented code block in Markdown,
  // so Obsidian would not render the child items as nested checkboxes
  const html = `<ul><li data-tag="to-do">Plan<ul><li data-tag="to-do">sub one</li><li data-tag="to-do:completed">sub two</li></ul></li><li data-tag="to-do">top</li></ul>`;
  assert.equal(htmlToMd(html), "- [ ] Plan\n    - [ ] sub one\n    - [x] sub two\n- [ ] top");
  const deep = `<ul><li data-tag="to-do">a<ul><li data-tag="to-do">b<ul><li data-tag="to-do">c</li></ul></li></ul></li></ul>`;
  assert.equal(htmlToMd(deep), "- [ ] a\n    - [ ] b\n        - [ ] c");
  // child <p data-tag> variant
  const pTag = `<ul><li><p data-tag="to-do">Plan</p><ul><li><p data-tag="to-do">sub</p></li></ul></li></ul>`;
  assert.equal(htmlToMd(pTag), "- [ ] Plan\n    - [ ] sub");
});

test("paragraphs following a list in the same block become indented continuation lines", () => {
  const html = `<div style="position:absolute;top:1px"><ul><li>New:</li><li>item</li></ul><p>CREATE MEMBER X</p><p>    + detail</p><br /><p>after blank</p></div>`;
  assert.equal(
    htmlToMd(html),
    "- New:\n- item\n\n  CREATE MEMBER X\n      + detail\n\n  after blank",
  );
});

test("leading indentation of a paragraph's first line is preserved", () => {
  const html = `<p>[Measures].[Bottom Waste (t)]</p><p>    + [Measures].[Slab Waste (t)]</p><p>    + [Measures].[Pulp (t)]</p><p>plain</p>`;
  assert.equal(
    htmlToMd(html),
    "\\[Measures\\].\\[Bottom Waste (t)\\]\n\n    + \\[Measures\\].\\[Slab Waste (t)\\]\n\n    + \\[Measures\\].\\[Pulp (t)\\]\n\nplain",
  );
});

test("&#160; (nbsp) indents and nbsp-only paragraphs (blank lines) survive", () => {
  // OneNote encodes a leading indent as &#160; and a blank line as a
  // paragraph containing only &#160;
  const html = `<p>SSID</p><p><span>&#160;</span></p><p><span>&#160;Test Wi-Fi</span></p><p>Pre-Shared Key</p><p>&#160;</p><p>&#160;example-pre-shared-key</p>`;
  assert.equal(htmlToMd(html), "SSID\n\n&nbsp;Test Wi-Fi\nPre-Shared Key\n\n&nbsp;example-pre-shared-key");
});

test("runs of indented (code-block) lines tighten into one block", () => {
  // consecutive indented lines = one code block, not separate paragraphs
  // with blank lines between (nbsp markers are reverted to spaces there)
  const html = `<p>function f (</p><p>      a  b</p><p>      c  d</p><p>      e  f</p><p>tail</p>`;
  assert.equal(htmlToMd(html), "function f (\n\n      a  b\n      c  d\n      e  f\n\ntail");
  // a run of only 2 stays separate paragraphs
  assert.equal(htmlToMd(`<p>x</p><p>    a</p><p>    b</p>`), "x\n\n    a\n\n    b");
});

test("explicit <br/> between paragraphs keeps a blank line (not tightened away)", () => {
  // <br/> between blocks = intentional empty line in OneNote; consecutive
  // plain paragraphs inside a group still tighten.
  const html = `<p>A</p><br /><p>B</p><p>C</p><br /><p>D</p><p>E</p><p>F</p>`;
  assert.equal(htmlToMd(html), "A\n\nB\nC\n\nD\nE\nF");
  // <br/> inside a paragraph is still a single line break
  assert.equal(htmlToMd(`<p>a<br />b</p><p>c</p><p>d</p>`), "a\nb\n\nc\n\nd");
});

test("runs of 3+ single-line plain paragraphs are tightened (unmarked lists)", () => {
  assert.equal(
    htmlToMd(`<p>Warcraft</p><p>Novy Tomb raider</p><p>Prince of Persia</p>`),
    "Warcraft\nNovy Tomb raider\nPrince of Persia",
  );
  // runs of only 2 stay normal paragraphs; headings/images/links excluded
  assert.equal(
    htmlToMd(`<h1>T</h1><p>a</p><p>b</p><p>c</p><p><img src="x" alt="i"/></p><p>see [x](y)</p>`),
    "# T\n\na\nb\nc\n\n![i](x)\n\nsee \\[x\\](y)",
  );
  assert.equal(htmlToMd(`<p>one</p><p>two</p>`), "one\n\ntwo");
});

test("absolutely positioned OneNote blocks render as separate paragraphs with --- separators", () => {
  const html = `<div style="position:absolute;left:1px;top:1px"><span>block A</span></div><p>text <span style="position:absolute;top:9px">block B</span> tail</p>`;
  // no leading separator before the first block
  assert.equal(htmlToMd(html), "block A\n\ntext\n\n---\n\nblock B\n\ntail");
});

test("list items stay tight even when split across positioned blocks", () => {
  const html = `<div style="position:absolute;top:1px"><ul><li>a</li><li>b</li></ul></div><div style="position:absolute;top:50px"><ul><li>c</li></ul></div>`;
  assert.equal(htmlToMd(html), "- a\n- b\n- c");
});

test("whitespace runs with newlines/tabs collapse; edge spaces collapse", () => {
  assert.equal(htmlToMd(`<p>a\t\t\n   b</p>`), "a b");
  assert.equal(htmlToMd(`<div>x</div>\n\n  \t\n<div>y</div>`), "x\n\ny");
  // pre keeps its whitespace
  assert.equal(htmlToMd(`<pre>a\t\tb</pre>`), "```\na\t\tb\n```");
});

test("intentional multi-space runs in text become &nbsp; (OneNote alignment)", () => {
  // renderers collapse plain spaces, so alignment would be lost without this
  assert.equal(htmlToMd(`<p>Tips server:  192.0.2.10</p>`), "Tips server:&nbsp;&nbsp;192.0.2.10");
  assert.equal(htmlToMd(`<p>a   b  c</p>`), "a&nbsp;&nbsp;&nbsp;b&nbsp;&nbsp;c");
  // a pure-space node between inline tags is one separator space, not alignment
  assert.equal(htmlToMd(`<p><b>a</b>   <b>b</b></p>`), "**a** **b**");
  // leading spaces of a block's first line still come from leadingContentIndent
  assert.equal(htmlToMd(`<p>x</p><p>    + detail</p>`), "x\n\n    + detail");
});

test("&nbsp; markers are dropped on indented code-block lines (entities show literally there)", () => {
  // a 4+ space indented line is a code block: plain spaces are preserved by
  // renderers inside it, but &nbsp; would render as literal text
  const html = `<p>function f (</p><p>      i_from               in       varchar2,      -- not null</p><p>plain  aligned</p>`;
  assert.equal(
    htmlToMd(html),
    "function f (\n\n      i\\_from               in       varchar2,      -- not null\n\nplain&nbsp;&nbsp;aligned",
  );
  // a deeply indented list item is not a code block — markers stay
  assert.equal(htmlToMd(`<ul><li>a<ul><li>b  c</li></ul></li></ul>`), "- a\n  - b&nbsp;&nbsp;c");
});

test("extractAttachmentLinks finds <a> and <object> resource links, in order", () => {
  const html = `<p><a href="https://example.com/page">web</a> <a href="https://graph.example/onenote/resources/r2/content">b.pdf</a><object data-attachment="a.json" data="https://graph.example/onenote/resources/r1/$value"/><a href="https://graph.example/onenote/resources/r2/content">b.pdf again</a></p>`;
  assert.deepEqual(extractAttachmentLinks(html), [
    { href: "https://graph.example/onenote/resources/r2/content", text: "b.pdf" },
    { href: "https://graph.example/onenote/resources/r1/$value", text: "a.json" },
  ]);
  assert.deepEqual(extractAttachmentLinks(`<a href="onenote:#page">x</a>`), []);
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
