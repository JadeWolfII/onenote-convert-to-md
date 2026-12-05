# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Version numbers are
the **VS Code extension** releases (the `.vsix` in `vscode-extension/`); the
CLI in the repo root rides along and is tagged with the same versions.

## [0.1.3] — Unreleased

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
  (`blocks` default / `all` **experimental** / `off`),
  `format.codeLanguageConfidence`, `format.codeLanguageExclude`,
  `format.sqlDialects` (sub-dialect tags `plsql`/`tsql`/… — default off,
  Obsidian-safe) and CLI flags `--code-language-*`, `--sql-dialects`.
- **`debug.saveSourceHtmlFiles`** (`--debug-source`) — save each page's raw
  OneNote HTML to `<pageDir>/_source/<page>.html` for inspecting the source.

### Changed

- `codeLanguageDetection` scope `"blocks"` now tags **only** renderer-identified
  code: OneNote-marked blocks (monospace/`<pre>`) and whole-div pasted snippets.
  Paragraph-level heuristics were removed — in OneNote HTML every line is its
  own `<p>`, so they misfired (tables/URLs fenced as code, snippets split).
  Plain-paragraph testing remains available in the experimental `"all"` scope.

### Fixed

- A whole plain-font `<div>` that is one pasted code snippet (e.g. a full
  script with `<br/>` section gaps) is now rendered as ONE code fence
  instead of being split.
- An image whose Graph resource URL contains parentheses (`users('…')`) is
  no longer absorbed into a surrounding code fence.
- A dangling single-line code header (ending with `(`, `{`, `,`) directly
  before a code run now joins the fence.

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
