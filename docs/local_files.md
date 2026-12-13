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

## Which files are supported

| Format | Support |
|---|---|
| `.mht` / `.mhtml` (OneNote "Save As → Web archive", single file web page) | ✅ supported |
| `.one` section files (incl. the automatic-backup folder) | ❌ not yet — see below |
| `.onetoc2` (notebook table of contents) | ❌ not used — the folder layout gives the tree |
| `.onepkg` (package of `.one` files) | ❌ not yet |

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
`--highlight-style`, `--on-conflict` (`skip` default / `overwrite` / `rename`
for existing `.md` files), `--code-language-detection` /
`--code-language-confidence` / `--code-language-exclude` / `--sql-dialects`.
`--out` defaults to `./onenote-export`. Passing a directory converts every
`.mht`/`.mhtml` inside it, recursively.

## Why `.one` is not supported yet

Modern `.one` section files are **not** OLE compound files — they are
[MS-ONESTORE](https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-onestore/ae670cd2-4b38-4b24-82d1-87cfb2cc3725)
revision-store binaries with compressed object data, and there is no
off-the-shelf JavaScript parser for them. The usual workaround is exactly the
`.mht` above: in OneNote use **File → Save As → Web archive (.mht)** (or
"Export" with the web-archive format) for the notebook/section you want to
migrate — one file covers all of its pages. `.one` support is planned as a
separate workstream (a hand-written MS-ONESTORE reader).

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
