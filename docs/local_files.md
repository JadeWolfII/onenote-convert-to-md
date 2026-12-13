# Converting locally saved OneNote files (offline)

The `local` command converts OneNote files saved on disk into Markdown —
**no Microsoft Graph sign-in and no client id needed**:

```bash
npm start -- local "knowledge base.mht" --out ./md-export
npm start -- local ./onenote-backup/ --out ./md-export   # a whole folder, recursive
```

Each `.mht`/`.mhtml` file becomes a folder `<out>/<fileBase>/` containing one
`.md` per OneNote page plus the embedded resources in `_images/`
(and `_attachments/` when present). Example: `knowledge base.mht` →
`md-export/knowledge base/Filters in cloud.md`, `…/_images/…`.
A `.one` section file becomes a folder `<out>/<sectionBase>/` the same way —
one `.md` per page in the section, images in `_images/`, embedded files in
`_attachments/`. A backup folder (one `.one` per section) therefore yields one
subfolder per section, matching the Graph export's tree. A `.onepkg` package
(a cabinet of `.one` files, e.g. "Save As → Package") is unpacked in memory
(stored/MSZIP/LZX) and becomes `<out>/<packageBase>/<sectionBase>/`, i.e. the
full `<notebook>/<section>/<page>.md` tree in one step.

## Which files are supported

| Format | Support |
|---|---|
| `.mht` / `.mhtml` (OneNote "Save As → Web archive", single file web page) | ✅ supported |
| `.one` section files (incl. the automatic-backup folder) | ✅ supported |
| `.onetoc2` (notebook table of contents) | ➖ not needed — the backup folder layout gives the tree |
| `.onepkg` (package of `.one` files, "Save As → Package") | ✅ supported — cabinet unpacked in memory (stored/MSZIP/LZX), `.one` entries convert like loose files |
| encrypted (password-protected) sections | ❌ clear error message |
| OneDrive/FSSHTTPB-packaged `.one` | ❌ clear error message |

## How the `.mht` conversion works

A `.mht` is a multipart MIME container: one big HTML document holding the
whole notebook/section (OneNote-flavored HTML, same shape as the Graph API
returns) plus the embedded images as binary parts. The importer:

1. parses the MIME parts (quoted-printable / base64 decoding included),
2. splits the HTML into pages on the page-title paragraph
   (`Calibri Light` 20 pt — the same style OneNote uses for page titles),
3. converts each page with the exact same pipeline as `export`/`convert`
   (`html-to-md` + code-language detection + frontmatter + H1 title); OneNote's
   invisible layout tables (`border=0` + 1 pt spacer cells) around the page
   body are unwrapped to normal flow, while real data tables still render as
   Markdown tables,
4. serves the embedded image parts to the resource downloader, so
   `knowledgebase_files/image001.png` references are saved as
   `_images/<page>_<n>.<ext>` (extension sniffed from the bytes) and the
   Markdown links are rewritten to them. Plain internet `http(s)` image URLs
   that are *not* embedded are fetched directly.

## Options

`local` reuses the usual format flags: `--frontmatter` / `--no-frontmatter`,
`--highlight-style`, `--on-conflict` (`skip` default / `overwrite` / `rename` / `update` — `update` overwrites a page only when the source `.mht`/`.one`/`.onepkg` file is newer than the existing `.md`)
for existing `.md` files), `--code-language-detection` /
`--code-language-confidence` / `--code-language-exclude` / `--sql-dialects`.
`--out` defaults to `./onenote-export`. Passing a directory converts every
`.mht`/`.mhtml`/`.one`/`.onepkg` inside it, recursively.

## How the `.one` conversion works

Modern `.one` section files are **not** OLE compound files — they are
[MS-ONESTORE](https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-onestore/ae670cd2-4b38-4b24-82d1-87cfb2cc3725)
revision-store binaries. The importer (`src/local/one-store.ts`,
`one-propset.ts`, `one-doc.ts`, `one-md.ts`) parses them directly:

1. header + transaction log (committed node counts) → file node list
   fragments → object spaces → latest revision → object declarations
   (global-id tables resolve the compact object ids),
2. each object's data chunk is an `ObjectSpaceObjectPropSet` — **not
   compressed** — decoded into typed properties (MS-OSHARED property set),
3. the section object graph is walked (`jcidSectionNode` → page series →
   per-page object spaces → page → outline elements → text runs / tables /
   images / attachments), and rendered to Markdown (headings, lists,
   checkboxes, GFM tables, links, inline formatting),
4. embedded binaries (images, attachments) are read from the file's
   FileDataStore and written to `_images/` / `_attachments/`; attachments are
   hoisted into a trailing `## Attachments` section exactly like the Graph
   export (inline spots keep a `[name](#attachments)` cross-link).

## How the `.onepkg` conversion works

A `.onepkg` file is a Microsoft Cabinet (MSCF) — usually a single folder with
one CFFILE per `.one` section (plus an `.onetoc2`). `src/local/cab.ts` parses
the CFHEADER/CFFOLDER/CFFILE/CFDATA structures and decompresses each folder:
stored (type 0), MSZIP (type 1, per-block "CK" + raw deflate via node:zlib) and
LZX (type 3, a decoder in `src/local/lzx.ts` ported from libarchive's
BSD-2-licensed `archive_read_support_format_cab.c`; the LZX window persists
across CFDATA blocks and blocks may span CFDATA boundaries). Quantum and
multi-part cabinets are rejected with a clear error. Each extracted `.one`
then goes through the same converter as a loose section file.

Validated on a real 20-section package ("knowledge base.onepkg", LZX
window 2^18): all 19 `.one` entries extract and parse — 181 pages, 126
images, 26 attachments, and the Markdown output is byte-identical to the
loose-backup import except for pages that changed between the two snapshots.

Validated on a real 20-section backup ("Knowledge base"): 181 pages,
126 images, 26 attachments. Known gaps: ink strokes and other exotic objects
are noted as "not exported" in place; pages whose content never synced into
the file keep only their title; `.onetoc2` is not parsed (the package/folder
layout already gives the notebook/section tree).

## Tips

- **Known limitation — flat output:** a whole-notebook `.mht` contains no
  section/subpage hierarchy (pages appear as a flat run of titles in
  navigation order; `filelist.xml` lists only embedded files), so all pages
  land in one `<out>/<fileBase>/` folder, unlike the Graph export's
  `<notebook>/<section>/<page>.md` tree. Workaround: in OneNote export each
  **section** separately as its own `.mht` and import the folder — each file
  then gets its own subfolder.
- Duplicate page titles inside one `.mht` get a `-2`, `-3`, … suffix on the
  `.md` file name.
- A single-page `.mht` (one page saved as web archive) keeps the file's base
  name as the note title.
