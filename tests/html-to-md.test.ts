import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeEntities, encodeMdPath, extractAttachmentLinks, extractImageSrcs, extractTags, htmlToMd } from "../src/html-to-md.ts";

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

test("OCR alt text moves to an invisible HTML comment; a real caption stays as alt", () => {
  const ocr = `Machine generated alternative text: company pc (2FR) ompany METSABOARD ...`;
  const html = `<p><img src="https://graph.example/r1/content" alt="${ocr}"/> <img src="https://graph.example/r2/content" alt="real caption"/></p>`;
  const md = htmlToMd(html, {
    imageResolver: (src, alt) => `![${alt}](_images/x.png)`,
  });
  assert.equal(
    md,
    `![](_images/x.png) <!-- onenote-image-alt: ${ocr} --> ![real caption](_images/x.png)`,
  );
});

test("long/multi-line alt without the OCR prefix is treated as metadata too", () => {
  const longAlt = "web.config - Notepad " + "x".repeat(120);
  const multiAlt = "line one\nline two";
  const md = htmlToMd(
    `<p><img src="a.png" alt="${longAlt}"/> <img src="b.png" alt="${multiAlt}"/> <img src="c.png" alt="short"/></p>`,
  );
  assert.equal(
    md,
    `![](a.png) <!-- onenote-image-alt: ${longAlt} --> ![](b.png) <!-- onenote-image-alt: line one\\nline two --> ![short](c.png)`,
  );
});

test("OCR comment is single-line and cannot terminate early", () => {
  const nasty = "line1\nline2 --> <script>alert(1)</script>";
  const md = htmlToMd(`<p><img src="a.png" alt="${nasty.replace(/\n/g, "\\n")}\nmore --> tail"/></p>`);
  assert.equal(md, '![](a.png) <!-- onenote-image-alt: line1\\nline2 - -> <script>alert(1)</script>\\nmore - -> tail -->');
  // the emitted comment must not contain a raw --> before its end
  const emitted = md.slice(md.indexOf("<!--"));
  assert.equal(emitted.indexOf("-->"), emitted.length - 3);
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
  assert.equal(htmlToMd(`<p>a<br />b</p><p>c</p><p>d</p>`), "a\nb\n\nc\nd");
});

test("runs of 2+ single-line plain paragraphs are tightened (unmarked lists)", () => {
  assert.equal(
    htmlToMd(`<p>Warcraft</p><p>Novy Tomb raider</p><p>Prince of Persia</p>`),
    "Warcraft\nNovy Tomb raider\nPrince of Persia",
  );
  // in OneNote, consecutive paragraphs without an empty paragraph between them
  // are adjacent lines (Enter), so even a run of 2 tightens; headings/images/links excluded
  assert.equal(
    htmlToMd(`<h1>T</h1><p>a</p><p>b</p><p>c</p><p><img src="x" alt="i"/></p><p>see [x](y)</p>`),
    "# T\n\na\nb\nc\n\n![i](x)\n\nsee \\[x\\](y)",
  );
  assert.equal(htmlToMd(`<p>one</p><p>two</p>`), "one\ntwo");
});

test("link whose text equals the URL exports as a bare URL (case_9 follow-up: link text == URL → bare autolink)", () => {
  // OneNote's cite renders as From <a href="u">u</a> — [u](u) is noisy;
  // bare URL + surrounding < > would be a CommonMark autolink, but < > in
  // text are escaped now — renderers still autolink the bare URL
  assert.equal(
    htmlToMd(`<p>From &lt;<a href="https://x.y/z?a=1#f">https://x.y/z?a=1#f</a>&gt;</p>`),
    "From \\<https://x.y/z?a=1#f\\>",
  );
  assert.equal(htmlToMd(`<p><a href="https://x.y/z">https://x.y/z</a></p>`), "https://x.y/z");
  // distinct link text keeps the normal [text](href) form
  assert.equal(htmlToMd(`<p><a href="https://x.y/z">click here</a></p>`), "[click here](https://x.y/z)");
});

test("case_9: <img> nested directly in <ul> is not lost", () => {
  // OneNote puts a pasted image as a direct child of <ul> (not inside <li>);
  // the image was downloaded but never referenced in the Markdown
  const html = `<ul><img src="https://graph.example/resources/abc/$value" alt="Machine generated alternative text: OCR junk" /><li>TESTSERVER01</li><li><br /></li></ul>`;
  assert.equal(
    htmlToMd(html, { imageResolver: () => "![](local.png)" }),
    "![](local.png) <!-- onenote-image-alt: Machine generated alternative text: OCR junk -->\n- TESTSERVER01\n-",
  );
  // without a resolver the remote src is kept (OCR alt still moved to the comment)
  assert.equal(
    htmlToMd(`<ul><img src="x.png" alt="Machine generated alternative text: OCR" /><li>a</li></ul>`),
    "![](x.png) <!-- onenote-image-alt: Machine generated alternative text: OCR -->\n- a",
  );
});

test("case_8: multi-line table cell keeps line breaks as <br>", () => {
  // a GFM pipe-table cell cannot hold a literal newline; <br> renders as a
  // line break inside the cell in Obsidian
  const html = `<table><tr><th>note</th><th>time</th></tr>
<tr><td>some files</td><td>9:44</td></tr>
<tr><td><p><b>Migration assistant</b> - SqlAdvisor.msi</p><p><b>SQL Server 2016</b> - en_sql.iso</p></td><td>9:46</td></tr></table>`;
  assert.equal(
    htmlToMd(html),
    "| note | time |\n| --- | --- |\n| some files | 9:44 |\n| **Migration assistant** - SqlAdvisor.msi<br>**SQL Server 2016** - en\\_sql.iso | 9:46 |",
  );
  // <br/> inside a cell works too; pipes are still escaped
  assert.equal(
    htmlToMd(`<table><tr><th>a</th></tr><tr><td>x<br/>y | z</td></tr></table>`),
    "| a |\n| --- |\n| x<br>y \\| z |",
  );
});

test("case_7: &#xFFFC; soft line breaks become real line breaks", () => {
  // Graph encodes OneNote's soft line break / inline-object placeholder as
  // &#xFFFC; (U+FFFC) and the indent as &#160; — all inside one <p>; the
  // export must keep one statement per line, not one long line with ￼ glyphs
  const html = `<p>public string GetUserDefaultMill(string userCode)&#xFFFC;&#160;&#160;{&#xFFFC;&#160;&#160;&#160;&#160;return null;&#xFFFC;</p>`;
  assert.equal(
    htmlToMd(html),
    "public string GetUserDefaultMill(string userCode)\n&nbsp;&nbsp;{\n&nbsp;&nbsp;&nbsp;&nbsp;return null;",
  );
});

test("case_5: Enter-adjacent paragraphs stay tight, explicit blank line survives", () => {
  // two <p>s in one positioned OneNote block = adjacent lines in OneNote
  // (no empty paragraph between) — no blank line in the export
  const adjacent = `<div style="position:absolute;top:100pt"><p>T-1001 : 01.3 - Testing, others</p><p>T-1002/1.2.3  grade report</p></div>`;
  assert.equal(htmlToMd(adjacent), "T-1001 : 01.3 - Testing, others\nT-1002/1.2.3&nbsp;&nbsp;grade report");
  // an explicit empty paragraph (&#160;-only) = intentional blank line in
  // OneNote — the blank-line marker survives the tightening
  const blank = `<div style="position:absolute;top:100pt"><p>T-1001 : 01.3</p><p><span>&#160;</span></p><p>T-1002 grade report</p></div>`;
  assert.equal(htmlToMd(blank), "T-1001 : 01.3\n\nT-1002 grade report");
  // separate positioned blocks keep their --- separator and stay apart
  const blocks = `<div style="position:absolute;top:100pt"><p>T-1001 : 01.3</p></div><div style="position:absolute;top:130pt"><p>T-1002 grade report</p></div>`;
  assert.equal(htmlToMd(blocks), "T-1001 : 01.3\n\n---\n\nT-1002 grade report");
});

test("absolutely positioned OneNote blocks render as separate paragraphs with --- separators", () => {
  const html = `<div style="position:absolute;left:1px;top:1px"><span>block A</span></div><p>text <span style="position:absolute;top:9px">block B</span> tail</p>`;
  // no leading separator before the first block; the first block and the
  // following paragraph are adjacent single-line paragraphs, so they tighten
  assert.equal(htmlToMd(html), "block A\ntext\n\n---\n\nblock B\ntail");
});

test("list items stay tight even when split across positioned blocks", () => {
  const html = `<div style="position:absolute;top:1px"><ul><li>a</li><li>b</li></ul></div><div style="position:absolute;top:50px"><ul><li>c</li></ul></div>`;
  assert.equal(htmlToMd(html), "- a\n- b\n- c");
});

test("whitespace runs with newlines/tabs collapse; edge spaces collapse", () => {
  assert.equal(htmlToMd(`<p>a\t\t\n   b</p>`), "a b");
  assert.equal(htmlToMd(`<div>x</div>\n\n  \t\n<div>y</div>`), "x\ny");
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

test("extractAttachmentLinks webObjects: <object data-attachment> with any http(s) data URL counts", () => {
  const html = `<object data-attachment="file.zip" data="https://files.example.com/file.zip"/>` +
    `<object data-attachment="local.bin" data="onenote:#x"/>` +
    `<a href="https://example.com/page">web</a>`;
  // default: web object data URLs are not attachments
  assert.deepEqual(extractAttachmentLinks(html), []);
  assert.deepEqual(extractAttachmentLinks(html, { webObjects: true }), [
    { href: "https://files.example.com/file.zip", text: "file.zip" },
  ]);
});

test("web-paste raw HTML: resourceUrlResolver rewrites img src/data-fullres-src and object data to local paths", () => {
  const img = "https://graph.example/onenote/resources/r1/$value";
  const att = "https://graph.example/onenote/resources/r2/$value";
  const html =
    `<div><p>Pasted <img alt="shot" width="480" src="${img}" data-fullres-src="${img}" data-src-type="image/png"/> here</p>` +
    `<p><object data-attachment="report.pdf" data="${att}"/></p>` +
    `<p><cite>From &lt;<a href="https://example.com">https://example.com</a>&gt;</cite></p></div>`;
  const resolve = (url: string) =>
    url === img ? "_images/Page_1.png" : url === att ? "_attachments/report.pdf" : null;
  const md = htmlToMd(html, { resourceUrlResolver: resolve });
  assert.match(md, /<img alt="shot" width="480" src="_images\/Page_1\.png" data-fullres-src="_images\/Page_1\.png" data-src-type="image\/png">/);
  assert.match(md, /<object data-attachment="report\.pdf" data="_attachments\/report\.pdf"><\/object>/);
  assert.doesNotMatch(md, /graph\.example/, "no original resource URLs left in the paste region");
  // without a resolver the original URLs pass through untouched
  const md2 = htmlToMd(html);
  assert.ok(md2.includes(`src="${img}"`), "original src kept without resolver");
});

test("attachmentResolver hoists a web <object data-attachment> too (not only Graph resource URLs)", () => {
  const md = htmlToMd(
    `<div><p>See <object data-attachment="file.zip" data="https://files.example.com/file.zip"/> now.</p></div>`,
    { attachmentResolver: (href) => (href === "https://files.example.com/file.zip" ? "_attachments/file.zip" : null) },
  );
  assert.equal(md, "See [file.zip](#attachments) now.\n\n## Attachments\n\n- [file.zip](_attachments/file.zip)");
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
  // < > are escaped too, so literal text stays literal when rendered
  assert.equal(htmlToMd(html), "Fish & Chips \\<tag\\> AB 2 \\* 3 \\_x\\_ \\[y\\]");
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

test("extractTags collects data-tag note tags, excluding to-do checkboxes, deduped in order", () => {
  assert.deepEqual(
    extractTags(
      `<p><span data-tag="important">a</span><span data-tag="to-do">b</span>` +
        `<span data-tag="question">c</span><span data-tag="important">d</span></p>` +
        `<p data-tag="to-do:completed">e</p>`,
    ),
    ["important", "question"],
  );
  assert.deepEqual(extractTags(`<p>no tags</p>`), []);
});

test("highlight (background-color) renders as ==…==; default backgrounds ignored", () => {
  assert.equal(
    htmlToMd(`<p><span style="background-color:#FFFF00">marked</span> plain</p>`),
    "==marked== plain",
  );
  assert.equal(htmlToMd(`<p><span style="background-color:#ffffff">x</span></p>`), "x");
  assert.equal(htmlToMd(`<p><span style="background:transparent">x</span></p>`), "x");
});

test("text color passes through as a span; default text colors are skipped", () => {
  assert.equal(
    htmlToMd(`<p><span style="color:#ff0000">red</span></p>`),
    '<span style="color:#ff0000">red</span>',
  );
  // OneNote serializes the automatic text color on most spans — no noise
  assert.equal(htmlToMd(`<p><span style="font-size:9.5pt;color:#222222">body</span></p>`), "body");
  assert.equal(htmlToMd(`<p><span style="color:black">b</span></p>`), "b");
  assert.equal(htmlToMd(`<p><span style="color:rgb(0,0,0)">b</span></p>`), "b");
});

test("highlight + bold + color compose on one span", () => {
  assert.equal(
    htmlToMd(`<p><span style="color:#ff0000;background-color:#FFFF00;font-weight:bold">x</span></p>`),
    '<span style="color:#ff0000">==**x**==</span>',
  );
});

test("sub/superscript via tags and vertical-align", () => {
  assert.equal(
    htmlToMd(`<p>x<sup>2</sup> and H<sub>2</sub>O, <span style="vertical-align:super">3</span></p>`),
    "x<sup>2</sup> and H<sub>2</sub>O, <sup>3</sup>",
  );
  assert.equal(htmlToMd(`<p><span style="vertical-align:sub">s</span></p>`), "<sub>s</sub>");
});

test("a backgrounded block div becomes an Obsidian callout", () => {
  const md = htmlToMd(
    `<div style="position:absolute;background-color:#E5F2FF"><p>First line</p><p>Second</p></div>`,
  );
  assert.ok(md.includes("> [!NOTE]\n> First line\n>\n> Second"), md);
  // a white-background div is NOT a callout
  assert.ok(!htmlToMd(`<div style="background-color:#fff"><p>x</p></div>`).includes("[!NOTE]"));
});

test("margin-left on a block indents with &nbsp; markers (36pt per level, capped at 4)", () => {
  const md = htmlToMd(
    `<div style="position:absolute;margin-left:36pt"><p>once</p></div>` +
      `<div style="position:absolute;margin-left:144pt"><p>deep</p></div>`,
  );
  assert.ok(md.includes("&nbsp;&nbsp;once"), md);
  assert.ok(md.includes("&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;deep"), md);
});

test("OMML equation markup is dropped, its <img> is kept", () => {
  const md = htmlToMd(
    `<p><m:oMath><m:r><m:t>x+1</m:t></m:r></m:oMath><img src="https://graph.example/r1/content" alt="eq"/></p>`,
    { imageResolver: (src) => (src.includes("r1") ? "![eq](_images/p_1.png)" : null) },
  );
  assert.equal(md, "![eq](_images/p_1.png)");
});

test("highlightStyle \"color\" keeps the highlight color as <mark style=...>", () => {
  assert.equal(
    htmlToMd(`<p><span style="background-color:#FFC000">amber</span></p>`, { highlightStyle: "color" }),
    '<mark style="background-color:#FFC000">amber</mark>',
  );
  // default ("mark") still uses ==…==
  assert.equal(htmlToMd(`<p><span style="background-color:#FFC000">amber</span></p>`), "==amber==");
  // color style composes with text color
  assert.equal(
    htmlToMd(`<p><span style="background-color:#FFFF00;color:#ff0000">x</span></p>`, { highlightStyle: "color" }),
    '<span style="color:#ff0000"><mark style="background-color:#FFFF00">x</mark></span>',
  );
});

test("monospace font span renders inline as code (backticks)", () => {
  assert.equal(
    htmlToMd(`<p><span>Call </span><span style="font-family:Consolas">get_items(a, b)</span><span> now.</span></p>`),
    "Call `get_items(a, b)` now.",
  );
  // other mono families count too
  assert.equal(
    htmlToMd(`<p><span>Set </span><span style="font-family:'Courier New',monospace">x = 1</span></p>`),
    "Set `x = 1`",
  );
});

test("an all-monospace block becomes a fenced code block", () => {
  const md = htmlToMd(
    `<div style="position:absolute;top:0;left:0"><p><span style="font-family:Consolas">SELECT * FROM Orders\nWHERE Status = 1;</span></p></div>`,
  );
  assert.equal(md, "```\nSELECT * FROM Orders\nWHERE Status = 1;\n```");
});

test("a mixed block keeps the mono span inline, the rest plain", () => {
  const md = htmlToMd(
    `<div style="position:absolute"><p><span>Normal </span><span style="font-family:Consolas">code()</span><span> text.</span></p></div>`,
  );
  assert.equal(md, "Normal `code()` text.");
});

test("non-monospace font is not code", () => {
  const md = htmlToMd(
    `<div style="position:absolute"><p><span style="font-family:Calibri">SELECT 1;</span></p></div>`,
  );
  assert.equal(md, "SELECT 1;");
});

test("a whole plain-font div that is one pasted code snippet renders as plain paragraphs (div code detection lives in the code-lang post-pass)", () => {
  const html = `<div style="position:absolute;left:48px;top:115px;width:624px">\r\n\t\t<p style="margin-top:0pt;margin-bottom:0pt">Declare @Object as Int;</p>\r\n\t\t<p style="margin-top:0pt;margin-bottom:0pt">Declare @ResponseText as NVARCHAR(4000);</p>\r\n\t\t<br />\r\n\t\t<p style="margin-top:0pt;margin-bottom:0pt">-- login</p>\r\n\t\t<br />\r\n\t\t<p style="margin-top:0pt;margin-bottom:0pt">EXEC sp_OACreate 'WinHttp.WinHttpRequest.5.1', @Object OUT;</p>\r\n\t\t<p style="margin-top:0pt;margin-bottom:0pt">EXEC sp_OAMethod @Object, 'send', null, @requestBody</p>\r\n\t\t<p style="margin-top:0pt;margin-bottom:0pt">EXEC sp_OAGetProperty @Object,'responseText', @ResponseText OUT</p>\r\n\t</div>`;
  const md = htmlToMd(html);
  assert.doesNotMatch(md, /```/, `renderer must not fence plain-font divs:\n${md}`);
  assert.match(md, /Declare @Object as Int;\nDeclare @ResponseText as NVARCHAR\(4000\);\n\n-- login\n\nEXEC sp\\_OACreate/);
});
test("a prose div is not fenced; a div with an image is not fenced", () => {
  const prose = htmlToMd(
    `<div style="position:absolute"><p>In the meeting we discussed the roadmap.</p><p>The team agreed on the next steps.</p><p>We will communicate changes in advance.</p></div>`,
  );
  assert.doesNotMatch(prose, /```/);
  const withImg = htmlToMd(
    `<div style="position:absolute"><p>Declare @Object as Int;</p><p>EXEC sp_OACreate 'x', @Object OUT;</p><p>EXEC sp_OAMethod @Object, 'send', null, @b</p><img src="https://graph.example/r1/$value" alt="shot"/></div>`,
  );
  assert.doesNotMatch(withImg, /```/);
});

test("a plain-font div with a link renders as normal paragraphs (link becomes a Markdown link, no fence)", () => {
  const html = `<div style="position:absolute">\r\n\t\t<p>EXEC sp_OAMethod @Object, 'Open', NULL, 'POST',  '<a href="http://example.com/svc">http://example.com/svc</a>', 'false'</p>\r\n\t\t<p>EXEC sp_OAMethod @Object, 'send', null, @requestBody;</p>\r\n\t\t<p>EXEC sp_OAGetProperty @Object,'responseText', @ResponseText OUT</p>\r\n\t</div>`;
  const md = htmlToMd(html);
  assert.doesNotMatch(md, /```/);
  assert.match(md, /http:\/\/example\.com\/svc/);
});

test("web-pasted block (From <url> cite) is emitted as raw HTML between marker comments", () => {
  const html =
    `<div style="position:absolute;top:10pt"><p><span style="color:#2a2a2a">Pasted <b>text</b></span></p>` +
    `<p><cite style="color:#595959">From &lt;<a href="https://example.com/page">https://example.com/page</a>&gt;</cite></p></div>` +
    `<div style="position:absolute;top:200pt"><p>Normal note text</p></div>`;
  const md = htmlToMd(html);
  // the paste div's position style is stripped (layout-only → attribute dropped)
  assert.match(md, /<!-- onenote-web-paste: https:\/\/example\.com\/page -->\n<div>/);
  assert.match(md, /<span style="color:#2a2a2a">Pasted <b>text<\/b><\/span>/);
  assert.match(md, /<cite style="color:#595959">From &lt;<a href="https:\/\/example\.com\/page">https:\/\/example\.com\/page<\/a>&gt;<\/cite>/);
  assert.match(md, /<!-- \/onenote-web-paste -->/);
  // the normal block is unaffected and stays outside the paste region
  assert.ok(md.indexOf("Normal note text") > md.indexOf("<!-- /onenote-web-paste -->"));
});

test("web-paste divs lose position/size styles but keep the rest", () => {
  const html =
    `<div style="position:absolute;left:48px;top:115px;width:624px">` +
    `<div style="position:absolute;left:48px;top:115px;width:624px;color:#333;background-color:#ffe">inner</div>` +
    `<p><cite>From &lt;<a href="https://example.com">https://example.com</a>&gt;</cite></p></div>`;
  const md = htmlToMd(html);
  // layout-only style attribute dropped entirely
  assert.match(md, /<div>\n?<div style="color:#333;background-color:#ffe">inner<\/div>/);
  assert.doesNotMatch(md, /position\s*:|left\s*:|top\s*:|width\s*:|height\s*:/i);
});

test("web-paste raw HTML is sanitized: script/style blocks, on*= handlers, javascript: URLs", () => {
  const html =
    `<div><p><span style="color:red">x</span></p>` +
    `<script>alert(1)</script><style>body{}</style>` +
    `<a href="javascript:evil()" onclick="evil()">click</a>` +
    `<a href="http://javascript:evil2()">click2</a>` +
    `<cite>From &lt;<a href="https://example.com">https://example.com</a>&gt;</cite></div>`;
  const md = htmlToMd(html);
  assert.doesNotMatch(md, /script>alert|body\{\}/i);
  assert.doesNotMatch(md, /onclick/i);
  assert.doesNotMatch(md, /javascript:/i);
  assert.match(md, /<a href="#">click<\/a>/);
  assert.match(md, /<a href="#">click2<\/a>/);
  // colors survive
  assert.match(md, /<span style="color:red">x<\/span>/);
});

test("decodeEntities covers the HTML4 named set and numeric refs", () => {
  assert.equal(decodeEntities("&scaron;&Scaron;&hellip;&euro;&mdash;&copy;"), "šŠ…€—©");
  assert.equal(decodeEntities("&#39;&#160;&#x2019;"), "'\u00a0’");
  assert.equal(decodeEntities("&#x160;"), "Š");
  assert.equal(decodeEntities("&unknown; &#xZZ;"), "&unknown; &#xZZ;"); // left as-is
});
test("web-paste raw HTML: entities decoded, FFFC becomes a <br>, nbsp kept as &nbsp;", () => {
  const html =
    `<div><p><span>it&#39;s&#160;fine&#xFFFC;done &scaron;koda</span></p>` +
    `<cite>From &lt;<a href="https://example.com">https://example.com</a>&gt;</cite></div>`;
  const md = htmlToMd(html);
  assert.ok(md.includes("it's&nbsp;fine<br>done škoda"), `serialized text:\n${md}`);
  assert.ok(!md.includes("￼"), "FFFC placeholder gone");
  assert.ok(!md.includes("&#39;") && !md.includes("&#xFFFC;"), "no raw numeric refs left");
});

test("cleanup does not rewrite &nbsp; inside tab-indented web-paste regions", () => {
  // the paste div's inter-tag whitespace is \r\n\t\t — cleanup's indented-line
  // rule must not touch the region
  const html =
    `<div style="position:absolute;top:0pt">\r\n\t\t<p><span style="color:black">a&#160;b</span> <span>￼</span></p>\r\n` +
    `<p><cite>From &lt;<a href="https://e.com">https://e.com</a>&gt;</cite></p></div>`;
  const md = htmlToMd(html);
  assert.ok(md.includes("a&nbsp;b"), `nbsp preserved:\n${md}`);
  assert.ok(md.includes("<br>"), `FFFC -> <br>:\n${md}`);
  assert.ok(md.includes("<!-- onenote-web-paste: https://e.com -->"), "marker kept");
});

test("adjacent monospace paragraphs merge into ONE fence; separated ones stay apart", () => {
  const mono = (t: string) => `<p><span style="font-family:Consolas">${t}</span></p>`;
  const html =
    `<div style="position:absolute;top:0pt"><p>StartDate:</p>${mono("=switch(")}${mono("  a=1,")}${mono("  b=2")}` +
    `<p>&#160;</p>${mono("single")}<p>EndDate:</p>${mono("=switch(")}${mono(")")}</div>`;
  const md = htmlToMd(html);
  const fences = md.match(/```\n[\s\S]*?\n```/g) ?? [];
  assert.equal(fences.length, 3, `expected 3 fences:\n${md}`);
  assert.ok(fences[0].includes("=switch(\n  a=1,\n  b=2"), `first run merged:\n${md}`);
  assert.ok(fences[1].includes("single"));
  assert.ok(fences[2].includes("=switch(\n)"));
  assert.ok(md.indexOf("StartDate:") < md.indexOf("=switch("), "prose before code");
});

test("OneNote layout table (border=0 + 1pt spacer cells) is unwrapped, not rendered as a pipe table", () => {
  // shape taken from a real .mht web-archive export (page body inside an
  // invisible layout table; content in one big rowspan cell)
  const html = `<div>
<table border=0 cellpadding=0 cellspacing=0 style='direction:ltr;border-collapse:collapse;border-width:0pt;width:13.9194in'>
 <tr>
  <td style='vertical-align:top;width:1px;height:1px;font-size:1pt'><p style='font-size:1pt'>&nbsp;</p></td>
  <td style='vertical-align:top;width:6.9402in;height:1px;font-size:1pt'><p style='font-size:1pt'></p></td>
  <td rowspan=2 style='vertical-align:top;width:6.1673in'>
   <ul type=disc><li><span style='font-family:Calibri;font-size:11.0pt'>Report can be unzipped</span></li></ul>
   <p><img src="knowledgebase_files/image001.png" width=588 height=630></p>
   <table border=1 style='border-collapse:collapse;border-style:solid;border-color:#A3A3A3;border-width:1pt'>
    <tr><td style='border-width:1pt'><p><b>Field</b></p></td><td style='border-width:1pt'><p><b>Description</b></p></td></tr>
    <tr><td style='border-width:1pt'><p>Server</p></td><td style='border-width:1pt'><p>The server name</p></td></tr>
   </table>
  </td>
 </tr>
 <tr>
  <td style='vertical-align:top;width:1px;font-size:1pt'><p style='font-size:1pt'>&nbsp;</p></td>
 </tr>
</table>
</div>`;
  const md = htmlToMd(html, {
    imageResolver: (src) => (src.includes("image001") ? "![alt](_images/Page_1.png)" : null),
  });
  // layout table unwrapped: no pipe-table wrapper around the whole body
  assert.ok(!md.includes("| --- | --- | --- |"), `layout table leaked as pipe table:\n${md}`);
  // content flows normally
  assert.match(md, /- Report can be unzipped/);
  assert.match(md, /!\[alt\]\(_images\/Page_1\.png\)/);
  // the nested REAL table (border=1) still renders as a pipe table
  assert.match(md, /\| \*\*Field\*\* \| \*\*Description\*\* \|/);
  assert.match(md, /\| Server \| The server name \|/);
});

test("borderless table WITHOUT 1pt spacer cells still renders as a pipe table", () => {
  const html = `<table border=0><tr><td><p>a</p></td><td><p>b</p></td></tr><tr><td><p>c</p></td><td><p>d</p></td></tr></table>`;
  const md = htmlToMd(html);
  assert.match(md, /\| a \| b \|/);
  assert.match(md, /\| c \| d \|/);
});

test(".mht hanging-indent paragraphs become nested list items with task markers", () => {
  // shape from a real .mht export: top-level items are <p> with a negative
  // text-indent and a To-Do checkbox <img>; sub-items are the following <ul>
  const todo = `<img src="f/image077.png" width=16 height=16 alt="To Do">&nbsp;`;
  const html = `<div>
<p style='margin:0in;text-indent:-.1666in'>${todo}<span>Needed support for MSSQL:</span></p>
<ul type=disc>
 <li>${todo}<span>Bom</span></li>
 <li>${todo}<span>Cost</span></li>
</ul>
<p style='margin:0in;text-indent:-.1666in'>${todo}<span>TIPS - BOM</span></p>
<p style='margin:0in;margin-left:.375in;text-indent:-.1666in'>${todo}<span>Inventory reports</span></p>
</div>`;
  const md = htmlToMd(html, { imageResolver: () => null });
  const lines = md.split("\n").filter((l) => l.trim());
  assert.deepEqual(lines, [
    "- [ ] Needed support for MSSQL:",
    "  - [ ] Bom",
    "  - [ ] Cost",
    "- [ ] TIPS - BOM",
    "  - [ ] Inventory reports",
  ]);
});

test(".mht sublist as direct <ul> child of a parent <ul> nests one level deeper", () => {
  // shape from a real .mht export: <ul type=circle> sits directly inside the
  // parent <ul type=disc>, between <li> elements (Graph nests it inside the <li>)
  const html = `<ul type=disc>
 <li><span>Agenda (15min)</span></li>
 <li><span>SSRS Overview</span></li>
 <li><span>Paginated reports</span></li>
 <ul type=circle>
  <li><span>What they are</span></li>
  <li><span>Possible data sources</span></li>
  <ul type=disc>
   <li><span>Deeper item</span></li>
  </ul>
 </ul>
 <li><span>Report development prerequisites</span></li>
</ul>`;
  const md = htmlToMd(`<div>${html}</div>`);
  const lines = md.split("\n").filter((l) => l.trim());
  assert.deepEqual(lines, [
    "- Agenda (15min)",
    "- SSRS Overview",
    "- Paginated reports",
    "  - What they are",
    "  - Possible data sources",
    "    - Deeper item",
    "- Report development prerequisites",
  ]);
});

test("link wrapping only a locally-resolved image renders as the bare image", () => {
  // .mht shape: <a href="remote-original"><img src="embedded part"></a>
  const html = `<p><a href="http://remote.example/image10.png"><img src="f/image031.png" alt="image"></a></p>`;
  const withResolver = htmlToMd(html, {
    imageResolver: (src, alt) => (src === "f/image031.png" ? `![${alt}](_images/Page_1.png)` : null),
  });
  assert.equal(withResolver.trim(), "![image](_images/Page_1.png)");
  // without a resolver the linked image is kept as-is (mdLink escapes the
  // inner brackets in the link text)
  const without = htmlToMd(html);
  assert.equal(without.trim(), "[!\\[image\\](f/image031.png)](http://remote.example/image10.png)");
});
