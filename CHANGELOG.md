# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Version numbers are
the **VS Code extension** releases (the `.vsix` in `vscode-extension/`); the
CLI in the repo root rides along and is tagged with the same versions.

## [1.0.2] — 2026-12-13

### Security

- Security hardening in local file import (`.one`/`.onepkg`/`.mht`/`.html`),
  resource downloading, and HTML/Markdown output handling. See the GitHub
  security advisories **GHSA-67mh-4wv8-2f99**, **GHSA-g3hv-75wg-m249**, and
  **GHSA-c859-jr93-m5j4** for details. **Upgrade recommended.**
- Dependency updates resolving the above (esbuild `^0.28.2`, minimatch
  `^11.0.13` via npm `overrides`); `npm audit` reports 0 vulnerabilities.
- Regression tests: `tests/security-regression.test.ts` (suite 255/255).

## [1.0.1] — 2026-12-13

### Added

- **New `onConflict: "update"` policy** (`--on-conflict update`,
  `export.onConflict`, VS Code `onenoteConvert.onConflict` + QuickPick) —
  cp -u semantics: an existing output file is overwritten only when the
  source is strictly newer, otherwise it is skipped. Page files compare the
  source file's mtime (`.mht`/`.one`/`.onepkg` local imports) or the Graph
  page's `lastModifiedDateTime` (exports) against the existing `.md`'s
  mtime; without a source timestamp (downloaded images/attachments) it
  conservatively skips.

### Fixed

- LZX decoder edge case in `.onepkg` extraction: an uncompressed block ending
  exactly at a CFDATA boundary no longer makes the reader run past the block
  output into a bogus "truncated stream" error (`src/local/lzx.ts`).

### Changed

- The test suite no longer depends on the gitignored local sample files
  (`knowledge/temp/local_test_data/…`) — those tests silently skipped on a
  fresh clone. `tests/local-onepkg.test.ts` now builds its own LZX-compressed
  cabinets in memory with a minimal test-only LZX encoder (verbatim blocks
  with literals and a match, an uncompressed block with odd-size padding, and a
  two-CFDATA case proving the LZX window persists across CFDATA blocks);
  `tests/local-one.test.ts` collector tests create their own scratch files.
  Suite: 241/241, no test touches gitignored paths.

## [1.0.0] — 2026-12-12

### Added

- **`.one` section files (MS-ONESTORE revision stores, e.g. the automatic
  backup folder) convert offline too** — the `local` command and the VS Code
  **Import local file(s)/folder…** pickers now accept `.mht`/`.mhtml`/`.one`.
  A hand-written MS-ONESTORE parser (`src/local/one-store.ts`, `one-propset.ts`,
  `one-doc.ts`, `one-md.ts`, `one.ts`; adapted from the MIT-licensed
  bonzewu/onenote) reads the header, transaction log, file node lists,
  revision manifests and object declarations, decodes the uncompressed
  ObjectSpaceObjectPropSet property sets, walks the section → page-series →
  page object graph and renders GFM Markdown (headings, lists, to-do
  checkboxes, tables, links, inline formatting); images/attachments come from
  the FileDataStore into `_images/`/`_attachments/`. Each `.one` becomes
  `<out>/<sectionBase>/<page>.md`, so a whole backup folder yields one
  folder per section. Validated on a real 20-section backup: 181 pages,
  126 images, 26 attachments. Encrypted sections and OneDrive FSSHTTPB files
  fail with a clear error; `.onetoc2` is not parsed (documented in
  `docs/local_files.md`).
- **`.onepkg` packages (OneNote "Save As → Package") convert offline too** —
  a `.onepkg` is a Microsoft Cabinet (MSCF) of `.one` section files. New
  `src/local/cab.ts` parses CFHEADER/CFFOLDER/CFFILE/CFDATA and decompresses
  stored, MSZIP (per-block "CK" + raw deflate) and LZX folders; the LZX
  decoder (`src/local/lzx.ts`) is ported from libarchive's BSD-2-licensed
  `archive_read_support_format_cab.c` (window persists across CFDATA blocks,
  blocks may span CFDATA boundaries, E8 translation supported). Each
  extracted `.one` converts exactly like a loose section file, so a package
  becomes `<out>/<packageBase>/<sectionBase>/<page>.md` — the full notebook
  tree in one step. Accepted by the `local` command and both VS Code import
  pickers. Quantum and multi-part cabinets fail with a clear error.
  Validated on a real 20-section package (LZX window 2^18, 3444 CFDATA
  blocks): all 19 `.one` entries extract, 181 pages / 126 images / 26
  attachments, output byte-identical to the loose-backup import except
  pages that changed between the snapshots.
- **New `local` command converts saved `.mht`/`.mhtml` web archives offline** —
  `onenote-convert-to-md local <file.mht|dir> [--out <dir>]` needs no client id
  or sign-in. A `.mht` (OneNote "Save As → Web archive") holds the whole
  notebook/section as one HTML document; the importer parses the multipart
  MIME container (quoted-printable/base64), splits pages on the `Calibri
  Light` 20 pt title paragraphs, converts each page with the same pipeline as
  `convert`/`export` (frontmatter, H1 title, code-language detection,
  highlight style, `--on-conflict`), and saves the embedded image parts into
  `_images/<page>_<n>.<ext>` with the links rewritten (extension sniffed
  from the bytes; non-embedded internet image URLs are fetched directly).
  Output: `<out>/<fileBase>/<page>.md`. A directory argument is searched
  recursively. New `src/local/mht.ts`;
  validated on a real 181-page / 135-image notebook export. Docs:
  `docs/local_files.md`.
- **VS Code extension: "OneNote: Import local file…" command on its own
  "Local files" view** — the sidebar container now has two views so the two
  action groups are visibly separated at first glance: **Notebooks**
  ($(notebook), Graph actions: sign in / refresh / export / dry run / filter
  pages) and **Local files** ($(files), offline actions: the ⇩ **Import local
  file(s)…** and 🗀 **Import local folder…** title-bar buttons + a welcome
  message with the same command links; separate file/folder pickers because a
  mixed dialog hides files on GTK/Linux).
  The commands convert locally saved
  `.mht`/`.mhtml` OneNote web archives to Markdown **without any sign-in**:
  pick the file(s) or a folder, then the output folder; each file becomes
  `<out>/<fileBase>/<page>.md` + `_images/` via the same `local` core
  (`src/local/mht.ts`) as the CLI, with progress + cancellation, the usual
  format settings (`frontmatter`, `highlightStyle`, `codeLanguage*`,
  `sqlDialects`, `downloadResources`) and the conflict policy. Rebuilt
  `onenote-convert-to-md-0.1.5.vsix` (22 files, 813.1 KB) carries the command.
- **`convert` command downloads resources into `_images/` / `_attachments/`** —
  img `src` and attachment hrefs that are http(s) URLs are downloaded next to
  the output .md (extension sniffed from the bytes) and the Markdown links
  are rewritten to the local files; attachments are hoisted to a trailing
  `## Attachments` section exactly like in `export`. Plain internet URLs are
  fetched directly, Graph resource URLs (`graph.microsoft.com/…/onenote/
  resources/…`) through the signed-in client when a client id is configured —
  without one, or on a failed download, the original URL is kept with a
  warning. `onenote:` and other non-http references are never downloaded.
  On by default; disable with `--no-download-resources` or
  `"convert": { "downloadResources": false }`. The download logic is now
  shared with `export` in `src/resources.ts`.
- **`downloadResources` option for `export` too** — new core
  `ExportOptions.downloadResources` (default `true`; the CLI flag and the
  `convert.downloadResources` settings key now apply to `export` as well:
  when off, resources keep their original Graph URLs and the dry-run
  manifest lists no image/attachment entries) and a new **VS Code extension
  setting `onenoteConvert.downloadResources`** (default `true`) passed to
  every export.

### Fixed

- **`.mht` local imports no longer wrap every page in a Markdown table** —
  OneNote web-archive exports place each page body inside an invisible
  layout table (`border=0` with 1 pt spacer gutter cells and one big
  `rowspan` content cell). `html-to-md.ts` now detects those layout tables
  (borderless + 1 pt spacer cells) and unwraps them to normal flow; real data
  tables — including borderless ones without 1 pt spacers and tables nested
  inside a layout cell — still render as pipe tables. Verified on the real
  `knowledge base.mht` (37 layout tables unwrapped, content tables kept).
- **`.mht` local imports move the page date into the YAML frontmatter** —
  web-archive pages carry the creation date as gray 10 pt paragraphs after
  the title ("čtvrtek 27. května 2021" + "7:13"); the importer parses them
  (Czech/English/numeric/ISO) into `created: "2021-05-27T07:13"` in the
  frontmatter and removes them from the body. `convert` on Graph `_source`
  dumps now also picks up `<meta name="created">`.
- **`.mht` local imports handle `<<file>>` attachment placeholders** —
  OneNote web archives mark file attachments as literal `<<name.ext>>` text
  (no `<object data-attachment>`). The importer rewrites them to attachment
  objects, so they land in `_attachments/<name>` and a trailing
  `## Attachments` section exactly like the Graph export. When the .mht does
  not embed the binary (common for whole-notebook saves), the
  `_attachments/<name>` reference is still emitted, annotated with
  "— not imported: missing in the .mht export", plus a warning in the log.
- **`.mht` local imports no longer emit broken linked images** — a web-paste
  image linked to its original remote URL
  (`<a href="…remote…"><img src="embedded part"></a>`) was rendered as
  `[![alt](_images/…)](http://…remote…)`, which many Markdown previewers
  cannot display. When the image resolves to a local file, the link wrapper
  is dropped and the bare `![alt](_images/…)` is emitted.
- **`.mht` local imports render OneNote lists correctly (2nd fix)** —
  web-archive exports also nest a sublist as a **direct `<ul>` child of the
  parent `<ul>`** (Graph nests it inside the `<li>`); `renderList` now indents
  such a child list one level so it renders as a child of the preceding item.
  Verified on the real `knowledge base.mht` (`2021 GSPP Training.md`,
  3 levels deep).
- **`.mht` local imports render OneNote lists correctly** — web-archive
  exports express list items as paragraphs with a negative `text-indent`
  (hanging indent) plus a To-Do checkbox `<img>`, not as `<li data-tag>` like
  the Graph HTML. `html-to-md.ts` now renders those as real Markdown list
  items (`- [ ]`/`- [x]` task markers when leading with a To-Do image) at
  the level given by `margin-left`, and a `<ul>` right after such an item
  nests one level deeper. Verified on the real `knowledge base.mht`
  (`Conversion TODOs.md` now nests correctly).
- **Web-paste raw HTML: divs no longer carry OneNote position/size styles** —
  `position`, `left`/`top`/`right`/`bottom`, `width`/`height` (incl.
  min-/max-) are stripped from `<div style="…">` inside `onenote-web-paste`
  regions (the attribute is dropped when nothing else remains), so absolute
  canvas coordinates like `position:absolute;left:48px;top:115px;width:624px`
  can no longer break the rendered Markdown note. Colors, fonts, borders
  etc. survive.
- **Raw web-paste regions no longer keep dead Graph resource URLs** — when
  resources inside a paste were downloaded, the serialized HTML's img
  `src`/`data-fullres-src` and `<object data>` are rewritten to the local
  `_images/`/`_attachments/` paths (new `MdOptions.resourceUrlResolver`);
  without a download the original URL is kept.

## [0.1.4] — 2026-12-08

### Added

- **VS Code extension: the 0.1.3 code-language settings are now exposed** —
  `onenoteConvert.codeLanguageDetection` (`marked`/`thorough`/`aggressive`/
  `off`, default `marked`), `onenoteConvert.codeLanguageConfidence`
  (default `0.2`), `onenoteConvert.codeLanguageExclude` (default
  `["markdown"]`), `onenoteConvert.sqlDialects` (default `false`) — and are
  passed to every export.
- **VS Code extension: the language-detection model ships in the .vsix** —
  `@vscode/vscode-languagedetection` is now a declared runtime dependency
  (kept external by esbuild; vsce packs its `node_modules` incl. the TF model
  files, ~1 MB, into the package), so ML code-language tagging works inside
  the extension too instead of degrading to bare fences. .vsix size grows
  ~42 KB → ~808 KB.
- **Per-page progress in the extension's export notification** — the popup
  now shows `OneNote export: <Notebook> (i/N) — <Page title> (k/M)` (new core
  `ExportOptions.onPageProgress` callback, reported per written page).

### Changed

- **Faster export startup** — the plan pass no longer waits on sequential
  Graph roundtrips: sections, section groups and every section's page
  listing are now prefetched concurrently (the plan itself stays sequential,
  so output file names are unchanged), `listNotebooks()` is cached per client
  instead of being fetched twice per run, and the extension preloads the
  language-detection model while the listing calls run.

### Fixed

- **Trailing `## Attachments` section no longer fenced as code** in `thorough`
  scope — the renderer's hoisted attachments section (heading + list) is now
  peeled out of whole-div snippets and stays outside the fence, and a line
  containing several links (e.g. the inline `[…](#attachments)` cross-links)
  counts as a link line. Reported on `CDC/Initial reload.md`, where the
  whole Attachments section ended up inside the `sql` fence.

### Changed

- **`codeLanguageDetection` default changed `thorough` → `marked`** (CLI,
  settings file, VS Code extension) — safer out of the box: only
  OneNote-marked code blocks get language tags; whole plain-text pastes are
  only inspected when `thorough` is selected explicitly.
  `codeLanguageConfidence` default remains `0.2`.

## [0.1.3] — 2026-12-07

### Added

- **`convert` CLI command** — converts ONE stored source file (a
  `_source/<page>.html` dump, or any saved OneNote page HTML) to Markdown
  fully offline: no Graph call, no sign-in, no client id
  (`convert --source <file.html> [--out <file.md|dir>]`, default output next
  to the source). Images/attachments keep their original src/href.
- **`convert.outToSourceParent`** settings key — write the converted .md into
  the parent folder of the source file's folder (next to `_source/`, where
  the original note's .md belongs). `--out` still wins.
- **Settings file grouped by category** — `auth` / `export` / `format` /
  `debug` / `convert` (e.g. `"debug": { "saveSourceHtmlFiles": true }`).
  `debugSource` was renamed to `debug.saveSourceHtmlFiles`; the old flat form
  still works (renamed key prints a "moved" warning).
- **ML code-block language detection** — monospace/`<pre>`/indented code and
  whole plain-font pasted snippets get a language tag on the fence
  (```` ```sql ```` …) via `@vscode/vscode-languagedetection` (the project's
  first runtime dependency, self-contained). Settings `format.codeLanguageDetection`
  (`thorough` default / `aggressive` **experimental** / `off`),
  `format.codeLanguageConfidence`, `format.codeLanguageExclude`,
  `format.sqlDialects` (sub-dialect tags `plsql`/`tsql`/… — default off,
  Obsidian-safe) and CLI flags `--code-language-*`, `--sql-dialects`.
- **`debug.saveSourceHtmlFiles`** (`--debug-source`) — save each page's raw
  OneNote HTML to `<pageDir>/_source/<page>.html` for inspecting the source.

### Changed

- `codeLanguageDetection` scope values renamed to user-friendly names:
  `"divs"` → `"thorough"` (still the default), `"blocks"` → `"marked"`,
  `"all"` → `"aggressive"` (`off` unchanged).
- `codeLanguageDetection` gained a new default scope `"thorough"` (levels:
  `thorough` / `marked` / `aggressive` / `off`). `"thorough"` tags the renderer-identified fences
  (monospace/`<pre>`) **plus** every plain-text chunk — one positioned div,
  delimited by `---` in the rendered Markdown — tested by the language model
  as a **single snippet** (blank lines inside a paste are kept, so a
  multi-section script stays one fence; a leading page-title heading is
  peeled off; text adjacent to an existing fence is left alone). The old
  renderer-side whole-div heuristic (`isCodeDiv`, ≥60% code-token lines) was
  removed: it missed scripts written one-fragment-per-line (e.g. PL/SQL
  column lists) and was SQL-biased. `"marked"` still tags only
  renderer-identified fences; `"aggressive"` (experimental) still tests plain
  paragraphs split on blank lines. Adjacent untagged fences are no longer
  merged before tagging — each fence is tagged strictly on its own.

### Fixed

- A whole plain-font `<div>` that is one pasted code snippet (e.g. a full
  script with `<br/>` section gaps) is now tagged as ONE code fence in the
  default `"thorough"` scope instead of being left as plain paragraphs.
- An image whose Graph resource URL contains parentheses (`users('…')`) is
  no longer absorbed into a surrounding code fence.
- A dangling single-line code header (ending with `(`, `{`, `,`) directly
  before a code run now joins the fence.
- OneNote's OCR search text (the img `alt`, with or without the "Machine
  generated alternative text" prefix) is no longer emitted as the visible
  `![alt](…)` text — long/multi-line alt is kept in an invisible single-line
  HTML comment next to the image (`![](…) <!-- onenote-image-alt: … -->`),
  so it stays searchable in the raw file without showing on the rendered
  page. Code-language detection skips such comment lines.
- An image whose Graph download fails during export now falls back to the
  `_images/<page>_<n>.<ext>` file a previous export already saved for that
  slot, instead of leaving the dead authenticated Graph URL in the page.
- **Web-pasted blocks are kept as raw HTML**: a block containing OneNote's
  `From <url>` citation is emitted verbatim between
  `<!-- onenote-web-paste: url -->` / `<!-- /onenote-web-paste -->` markers
  (script/style blocks, `on*=` handlers and `javascript:` URLs stripped), so
  the Markdown viewer renders it with its original styling instead of
  flattening it to text that code detection mis-tags (e.g. as `dm`). The
  `thorough`/`marked` detection scopes skip these regions; `aggressive`
  still tests them. Inside the raw HTML, entities are decoded via the full
  HTML 4.01 named-entity set (previously only 6 were known) and re-encoded
  minimally (`&amp;`/`&lt;`/`&gt;`/`&nbsp;`); OneNote's U+FFFC soft line
  break becomes a `<br>` (visible both in the raw text and when the viewer
  renders the HTML — a plain newline would collapse there) and the BOM is
  dropped. Paste regions are exempt from the indented-line `&nbsp;` rewrite
  and the prose tidy pass, so their spacing survives verbatim.
- Adjacent OneNote-marked code lines (each line its own monospace `<p>`)
  inside one block now merge into a **single fenced code block** instead of
  one fence per line; runs separated by prose or a blank line stay apart.

## [0.1.2] — 2026-12-03

- Activity-bar icon switched to the set-square tile glyph (monochrome SVG
  mask for VS Code's activity bar).
- Extension rebuilt as `onenote-convert-to-md-0.1.2.vsix`.

## [0.1.1] — 2026-12-03

- Application icons generated from user-supplied artwork
  (`src/image/icons/`, marketplace icon `vscode-extension/media/icon.png`).
- MIT license added (required for Open VSX publishing); bundled into the
  .vsix.

## [0.1.0] — 2026-12-02

- Initial VS Code extension release: sidebar notebook/section tree with
  checkboxes, device-code sign-in (shared token cache), Export / Dry-run /
  Filter commands, settings, conflict handling, history diff.
- CLI: `list` / `export` (single notebook or `--all` batch) via Microsoft
  Graph, Markdown tree with `_images/` / `_attachments/`, frontmatter,
  link styles, dry-run manifest, `.onenote-export.json` history + diff.
