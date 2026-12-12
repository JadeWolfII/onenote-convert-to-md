import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  collectMhtFiles,
  convertMhtFile,
  parseMht,
  resolveMhtPart,
  splitMhtPages,
} from "../src/local/mht.ts";
import { parseArgs } from "../src/args.ts";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const tempDir = () => fs.mkdtemp(path.join(repoRoot, "knowledge/temp/local-mht-test-"));

// minimal PNG (magic bytes are all detectExtension needs)
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

const BOUNDARY = "----=_NextPart_TEST.123";

const PAGE_1 = `<p style='margin:0in;font-family:"Calibri Light";font-size:20.0pt'>First page</p>
<p style='margin:0in;font-family:Calibri;font-size:11.0pt'>Hello =3D world</p>
<p><img src="notebook_files/image001.png"></p>`;
const PAGE_2 = `<p style='margin:0in;font-family:"Calibri Light";font-size:20.0pt'>Second &amp; last</p>
<ul type=disc><li><span style='font-family:Calibri;font-size:11.0pt'>item one</span></li></ul>`;

function buildMht(): Buffer {
  const html = `<html><body><div>${PAGE_1}\r\n</div><div>${PAGE_2}\r\n</div></body></html>`;
  const text =
    `MIME-Version: 1.0\r\n` +
    `Content-Type: multipart/related; boundary="${BOUNDARY}"\r\n` +
    `\r\n` +
    `--${BOUNDARY}\r\n` +
    `Content-Location: file:///C:/ABC123/notebook.htm\r\n` +
    `Content-Transfer-Encoding: quoted-printable\r\n` +
    `Content-Type: text/html; charset="utf-8"\r\n` +
    `\r\n` +
    html + `\r\n` +
    `--${BOUNDARY}\r\n` +
    `Content-Location: file:///C:/ABC123/notebook_files/image001.png\r\n` +
    `Content-Transfer-Encoding: base64\r\n` +
    `Content-Type: image/png\r\n` +
    `\r\n` +
    PNG.toString("base64") + `\r\n` +
    `--${BOUNDARY}--\r\n`;
  return Buffer.from(text, "latin1");
}

test("parseMht: splits parts, decodes quoted-printable html and base64 image", () => {
  const doc = parseMht(buildMht());
  assert.match(doc.html, /Hello = world/); // =3D decoded by QP
  assert.equal(doc.parts.length, 2);
  const img = doc.parts.find((p) => p.contentType === "image/png");
  assert.ok(img);
  assert.deepEqual(img.data, PNG);
  assert.equal(img.location, "file:///C:/ABC123/notebook_files/image001.png");
});

test("parseMht: rejects non-multipart input with a clear error", () => {
  assert.throws(() => parseMht(Buffer.from("hello world, not mime at all")), /not a (MIME|multipart)/);
  assert.throws(
    () => parseMht(Buffer.from(`Content-Type: text/plain\r\n\r\nbody`)),
    /not a multipart/,
  );
});

test("splitMhtPages: splits on 20pt Calibri-Light title paragraphs", () => {
  const doc = parseMht(buildMht());
  const pages = splitMhtPages(doc.html);
  assert.equal(pages.length, 2);
  assert.equal(pages[0].title, "First page");
  assert.equal(pages[1].title, "Second & last"); // entity decoded
  // the title <p> is removed from the chunk (converter re-adds it as H1)
  assert.ok(!pages[0].html.includes("font-size:20.0pt"));
  assert.match(pages[0].html, /Hello = world/);
  assert.match(pages[1].html, /item one/);
});

test("splitMhtPages: no title paragraph → empty list (caller falls back to one page)", () => {
  assert.deepEqual(splitMhtPages("<html><body><p>plain</p></body></html>"), []);
});

test("resolveMhtPart: matches relative refs by Content-Location suffix and absolute locations", () => {
  const doc = parseMht(buildMht());
  assert.ok(resolveMhtPart(doc.parts, "notebook_files/image001.png"));
  assert.ok(resolveMhtPart(doc.parts, "file:///C:/ABC123/notebook_files/image001.png"));
  assert.equal(resolveMhtPart(doc.parts, "notebook_files/missing.png"), null);
});

test("collectMhtFiles: accepts a file, walks directories, rejects other types", async () => {
  const dir = await tempDir();
  await fs.mkdir(path.join(dir, "sub"), { recursive: true });
  const f1 = path.join(dir, "a.mht");
  const f2 = path.join(dir, "sub", "b.mhtml");
  await fs.writeFile(f1, buildMht());
  await fs.writeFile(f2, buildMht());
  await fs.writeFile(path.join(dir, "section.one"), Buffer.from([0, 1, 2]));
  assert.deepEqual(await collectMhtFiles(f1), [f1]);
  assert.deepEqual(await collectMhtFiles(dir), [f1, f2]);
  await assert.rejects(() => collectMhtFiles(path.join(dir, "section.one")), /unsupported file type/);
  await assert.rejects(() => collectMhtFiles(path.join(dir, "nope")), /path not found/);
});

test("convertMhtFile: end-to-end — pages as .md, image extracted to _images and rewritten", async () => {
  const dir = await tempDir();
  const mht = path.join(dir, "notebook.mht");
  await fs.writeFile(mht, buildMht());
  const out = path.join(dir, "out");
  const result = await convertMhtFile(mht, {
    outDir: out,
    defaultTitle: "notebook",
    codeLanguageDetection: "off",
    onConflict: "skip",
  });
  assert.equal(result.pages, 2);
  assert.equal(result.images, 1);
  const pageDir = path.join(out, "notebook");
  const md1 = await fs.readFile(path.join(pageDir, "First page.md"), "utf8");
  assert.match(md1, /^---\ntitle: "First page"\n---/);
  assert.match(md1, /^# First page$/m);
  assert.match(md1, /Hello = world/);
  assert.match(md1, /!\[\]\(_images\/First%20page_1\.png\)/);
  assert.ok(!md1.includes("notebook_files/image001.png"));
  // the title paragraph is not duplicated as a body paragraph
  assert.equal(md1.match(/First page/g)!.length, 2); // frontmatter + H1 only
  const png = await fs.readFile(path.join(pageDir, "_images", "First page_1.png"));
  assert.deepEqual(png, PNG);
  const md2 = await fs.readFile(path.join(pageDir, "Second & last.md"), "utf8");
  assert.match(md2, /- item one/);
});

test("convertMhtFile: single-page .mht without title paragraphs uses the default title", async () => {
  const dir = await tempDir();
  const html = `<html><body><p style='font-family:Calibri;font-size:11.0pt'>just text</p></body></html>`;
  const mht = path.join(dir, "single.mht");
  await fs.writeFile(
    mht,
    Buffer.from(
      `Content-Type: multipart/related; boundary="${BOUNDARY}"\r\n\r\n` +
        `--${BOUNDARY}\r\nContent-Type: text/html\r\n\r\n${html}\r\n--${BOUNDARY}--\r\n`,
      "latin1",
    ),
  );
  const out = path.join(dir, "out");
  const result = await convertMhtFile(mht, {
    outDir: out,
    defaultTitle: "single",
    codeLanguageDetection: "off",
  });
  assert.equal(result.pages, 1);
  const md = await fs.readFile(path.join(out, "single", "single.md"), "utf8");
  assert.match(md, /^# single$/m);
  assert.match(md, /just text/);
});

test("convertMhtFile: onConflict skip keeps the existing page and counts it", async () => {
  const dir = await tempDir();
  const mht = path.join(dir, "notebook.mht");
  await fs.writeFile(mht, buildMht());
  const out = path.join(dir, "out");
  const opts = { outDir: out, defaultTitle: "notebook", codeLanguageDetection: "off" as const, onConflict: "skip" as const };
  const first = await convertMhtFile(mht, opts);
  assert.equal(first.pages, 2);
  assert.equal(first.skipped, 0);
  const second = await convertMhtFile(mht, opts);
  assert.equal(second.pages, 0);
  assert.equal(second.skipped, 2);
});

test("parseArgs: local takes a positional path and flags", () => {
  const args = parseArgs(["local", "some dir/file.mht", "--out", "exported", "--no-frontmatter"]);
  assert.equal(args.command, "local");
  assert.equal(args.path, "some dir/file.mht");
  assert.equal(args.out, "exported");
  assert.equal(args.frontmatter, false);
});

test("convertMhtFile: <<file>> placeholders become _attachments entries (embedded part saved; missing binary still referenced)", async () => {
  const dir = await tempDir();
  const html = `<html><body><div>
<p style='margin:0in;font-family:"Calibri Light";font-size:20.0pt'>With attach</p>
<p>&lt;&lt;notes.txt&gt;&gt;</p>
<p>&lt;&lt;missing.pptx&gt;&gt;</p>
</div></body></html>`;
  const text =
    `MIME-Version: 1.0\r\nContent-Type: multipart/related; boundary="${BOUNDARY}"\r\n\r\n` +
    `--${BOUNDARY}\r\nContent-Type: text/html\r\n\r\n${html}\r\n` +
    `--${BOUNDARY}\r\nContent-Location: file:///C:/X/notebook_files/notes.txt\r\nContent-Type: text/plain\r\n\r\nhello attachment\r\n` +
    `--${BOUNDARY}--\r\n`;
  const mht = path.join(dir, "nb.mht");
  await fs.writeFile(mht, Buffer.from(text, "latin1"));
  const out = path.join(dir, "out");
  const warnings: string[] = [];
  const result = await convertMhtFile(mht, {
    outDir: out,
    defaultTitle: "nb",
    codeLanguageDetection: "off",
    log: (m) => warnings.push(m),
  });
  assert.equal(result.attachments, 1); // only the embedded one was written
  const md = await fs.readFile(path.join(out, "nb", "With attach.md"), "utf8");
  assert.match(md, /## Attachments/);
  assert.match(md, /- \[notes\.txt\]\(_attachments\/notes\.txt\)/);
  assert.match(md, /- \[missing\.pptx\]\(_attachments\/missing\.pptx\) — not imported: missing in the \.mht export/); // referenced + annotated
  assert.doesNotMatch(md, /notes\.txt\]\(_attachments\/notes\.txt\) —/); // embedded one has no note
  assert.ok(!md.includes("mhtatt:") && !md.includes("<<"), `no raw placeholder left:\n${md}`);
  assert.equal(await fs.readFile(path.join(out, "nb", "_attachments", "notes.txt"), "utf8"), "hello attachment");
  assert.ok(warnings.some((w) => w.includes("missing.pptx") && w.includes("not embedded")));
});

test("convertMhtFile: Czech date/time paragraphs move to frontmatter created and leave the body", async () => {
  const dir = await tempDir();
  // real .mht QP-encodes non-ASCII — do the same for the Czech date line
  const qp = (s: string) =>
    s.replace(/[^\x20-\x7e\r\n]/g, (c) =>
      Buffer.from(c, "utf8").toString("hex").replace(/../g, "=$&").toUpperCase(),
    );
  const html = qp(`<html><body><div>
<p style='margin:0in;font-family:"Calibri Light";font-size:20.0pt'>Some note</p>
<p style='margin:0in;font-family:Calibri;font-size:10.0pt;color:#767676' lang=cs>čtvrtek 27. května 2021</p>
<p style='margin:0in;font-family:Calibri;font-size:10.0pt;color:#767676' lang=cs>7:13</p>
<p style='margin:0in;font-family:Calibri;font-size:11.0pt'>Body text</p>
</div></body></html>`);
  const text =
    `MIME-Version: 1.0\r\nContent-Type: multipart/related; boundary="${BOUNDARY}"\r\n` +
    `Content-Transfer-Encoding: quoted-printable\r\n\r\n` +
    `--${BOUNDARY}\r\nContent-Type: text/html\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n${html}\r\n--${BOUNDARY}--\r\n`;
  const mht = path.join(dir, "nb.mht");
  await fs.writeFile(mht, Buffer.from(text, "latin1"));
  const out = path.join(dir, "out");
  await convertMhtFile(mht, { outDir: out, defaultTitle: "nb", codeLanguageDetection: "off" });
  const md = await fs.readFile(path.join(out, "nb", "Some note.md"), "utf8");
  assert.match(md, /^---\ntitle: "Some note"\ncreated: "2021-05-27T07:13"\n---/m);
  assert.ok(!md.includes("května"), `date line left in body:\n${md}`);
  assert.match(md, /Body text/);
});
