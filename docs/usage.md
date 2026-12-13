# Usage guide

How to run onenote-convert-to-md: setup, commands, the settings file
(`.onenote-convert-md.json`) with **all** options, and what the output looks
like. For the per-option detail see [settings.md](settings.md); for the Entra
app registration see [setup_entra_app.md](setup_entra_app.md); for the VS Code
extension see [vscode_extension.md](vscode_extension.md).

## Prerequisites

- **Node.js 22.18+** — the CLI runs the TypeScript sources directly, no build
  step, zero runtime dependencies.
- A **Microsoft Entra app registration** with the `Notes.Read` delegated
  permission and public-client (device-code) flow enabled — five minutes,
  step-by-step in [setup_entra_app.md](setup_entra_app.md). Its
  *Application (client) ID* is your `clientId`.

## Quick start

```bash
# from the repository root — note the `--` after `npm start`: without it npm
# swallows the arguments and the CLI never sees them
npm start -- list                                            # list your notebooks
npm start -- export --notebook Work --out ./export           # export one notebook
npm start -- export --all --out ./migration                  # export ALL notebooks
npm start -- export --config="~/onenote-convert-md.json"     # settings file in $HOME
```

`export` is the default command, so
`npm start -- --notebook Work --out ./export` works too. Both `--flag value`
and `--flag=value` forms are accepted, and a leading `~` in `--out`/`--config`
is expanded to your home directory (even inside quotes, where the shell does
not expand it).

On the first run the CLI prints a device-code sign-in message:

```
To sign in, use a web browser to open https://microsoft.com/devicelogin and enter code XXXXXXXX
```

Open the link, enter the code, sign in with your Microsoft account. The token
is cached in **`~/.onenote-convert-to-md/token.json`** (refresh token
included) — later runs are silent. Delete that file to sign in again.

The client id comes from `--client-id <id>` or the **`ONENOTE_CLIENT_ID`**
environment variable; a settings-file `clientId` also works (see below).

## Commands and CLI flags

| Command / flag | Meaning |
|---|---|
| `list` | print all notebooks (`name<TAB>id`) |
| `export` (default) | export a notebook |
| `convert` | convert ONE stored source file (see below) |
| `local <file\|dir>` | convert locally saved OneNote files offline — `.mht`/`.mhtml` web archives, `.one` section files, `.onepkg` packages — no sign-in (see [docs/local_files.md](local_files.md)) |
| `--notebook, -n <name\|id>` | notebook to export (required unless `--all` / `all`) |
| `--source <file.html>` | stored OneNote page HTML to convert (`convert`; e.g. a `_source/<page>.html` saved with `--debug-source`) |
| `--out, -o <dir>` | output directory (default `./onenote-export`); for `convert`: a `.md` file or a directory, default `<sourceDir>/<sourceBase>.md` |
| `--client-id <id>` | Entra app registration client id |
| `--all` | export every notebook into `<out>/<notebook>/` (batch) |
| `--dry-run` | print the manifest (pages/images/attachments with target paths) + diff vs. history; write nothing |
| `--on-conflict <policy>` | `skip` (default) / `overwrite` / `rename` / `update` for existing output files — `update` overwrites only when the source is newer than the existing file (cp -u) |
| `--sections <a,b,c>` | comma-separated section names/ids to export (default: all) |
| `--frontmatter` / `--no-frontmatter` | YAML frontmatter per page (default: on) |
| `--link-style <style>` | `relative` (default) / `wikilinks` — internal page link style |
| `--highlight-style <style>` | `mark` (default) / `color` — highlight rendering |
| `--code-language-detection <scope>` | `marked` (default) / `thorough` / `aggressive` (experimental) / `off` — tag code with the detected language (marked: marked code fences only; thorough: marked code + whole plain-text segments) |
| `--code-language-confidence <0–1>` | minimum confidence for a language tag (default: `0.2`) |
| `--code-language-exclude <a,b>` | comma-separated languages never tagged (default: `markdown`) |
| `--sql-dialects` / `--no-sql-dialects` | refine `sql` fences to `plsql`/`tsql`/… (default: off) |
| `--debug-source` | save each page's raw OneNote HTML to `<pageDir>/_source/<page>.html` (default: off) |
| `--download-resources` / `--no-download-resources` | `convert` only: download img/attachment resources with an http(s) src/href into `_images/`/`_attachments/` next to the output .md and rewrite the links (default: on; Graph URLs need a client id, internet URLs download directly) |
| `--config <path>` | settings file path (default: `.onenote-convert-md.json` in the cwd; `~` expanded) |
| `-h, --help` | usage summary |

All flags also accept the `--flag=value` form (e.g. `--out=./export`).
Every flag except `--config`/`--help` has a matching key in the settings file
(see the options table below) — CLI flags override the file.

## Converting a single stored note (offline)

```bash
npm start -- convert --source ./export/Work/Projects/_source/Meeting.html
npm start -- convert --source ./dump.html --out ./converted/        # out = directory
npm start -- convert --source ./dump.html --out=./converted/d.md   # out = .md file
```

`convert` turns **one already stored OneNote page HTML file** (for example a
`_source/<page>.html` saved by `--debug-source`) into a Markdown file — the
fast loop for testing converter changes: dump a page once with
`--debug-source`, then re-run `convert` on it while iterating. No sign-in is
required unless the stored HTML references Graph resource URLs (those are
downloaded through an authenticated client when a client id is set).

- Output defaults to `<sourceDir>/<sourceBase>.md` next to the source file;
  `--out` accepts a `.md` file path or a directory. With the settings key
  `"outToSourceParent": true` the .md instead goes into the **parent folder
  of the source file's folder** — a `_source/<page>.html` lands next to
  `_source/`, where the original note's .md belongs in a full export
  (`--out` still wins over the toggle; the toggle wins over `outDir`).
- The note title is the source file's base name (unless the body already
  starts with an H1); frontmatter carries title + tags extracted from the
  HTML (no created/modified dates are available locally).
- Images and attachments with an **http(s) `src`/`href`** are downloaded into
  `_images/<page>_<n>.<ext>` / `_attachments/<name>` next to the output .md
  (extension sniffed from the bytes) and the links are rewritten — plain
  internet URLs are fetched directly, Graph resource URLs (`…/onenote/
  resources/…/$value`) via the signed-in client when a client id is
  configured. Without a client id, or when a download fails, the original
  URL is kept with a warning. Internal `onenote:` links and other non-http
  references are always left as-is. Disable with `--no-download-resources`
  (or `"convert": { "downloadResources": false }`).
- `--frontmatter`, `--highlight-style`, `--on-conflict` and the
  `--code-language-*` flags work exactly as in `export`.

## Converting local OneNote files (offline: `.mht`, `.one`, `.onepkg`)

```bash
npm start -- local "knowledge base.mht" --out ./md-export
npm start -- local ./onenote-backup/ --out ./md-export      # whole folder, recursive
npm start -- local "knowledge base.onepkg" --out ./md-export # whole-notebook package
```

`local` converts OneNote files saved on disk — fully offline, no client id:

- **`.mht`/`.mhtml` web archives** ("Save As → Web archive") →
  `<out>/<fileBase>/<page>.md` + `_images/` (and `_attachments/`).
- **`.one` section files** (MS-ONESTORE revision stores, e.g. the
  automatic-backup folder) → `<out>/<sectionBase>/<page>.md` +
  `_images/`/`_attachments/`; a backup folder with one `.one` per section
  yields one subfolder per section.
- **`.onepkg` packages** ("Save As → Package": a cabinet of `.one` files) are
  unpacked in memory (stored/MSZIP/LZX) → `<out>/<packageBase>/<sectionBase>/<page>.md`,
  i.e. the full `<notebook>/<section>/<page>.md` tree in one step.

A directory argument is searched recursively for all three types. Full
details: [docs/local_files.md](local_files.md).

## The settings file (config)

Instead of long flag lists, every option can live in a JSON settings file —
the **`.onenote-convert-md.json`** in the directory you run the CLI from
(this is the "config.json" of the tool), with keys **grouped by category**
(`auth` / `export` / `format` / `debug` / `convert` — the old flat form
still works). A ready-to-copy template with every key at its default value
ships as
[`onenote-convert-md.example.json`](../onenote-convert-md.example.json):

```bash
cp onenote-convert-md.example.json .onenote-convert-md.json   # then edit
```

- Default location: `.onenote-convert-md.json` in the **current working
  directory** (where you run the CLI from) — a file in `$HOME` is *not*
  picked up automatically. If absent, it is silently skipped.
- `--config <path>` (or `--config=<path>`) points at a different file,
  e.g. `--config="~/onenote-convert-md.json"` — a leading `~` is expanded by
  the CLI itself. A missing file at an **explicit** path is an error.
- **Precedence:** `CLI flag > settings file > environment variable > built-in
  default`. An empty `"auth": { "clientId": "" }` (as in the copied example) counts as
  *unset*, so it never shadows `ONENOTE_CLIENT_ID`.
- **Validation:** the file must be a JSON object. Invalid JSON, a non-object
  root, or a missing explicit file aborts with an error. Unknown keys and
  wrong-typed values print a `warning:` line and are ignored; the rest of
  the file still applies.

### All options

| Key | Type | Default | CLI equivalent | Meaning |
|---|---|---|---|---|
| `export.notebook` | string | — | `--notebook, -n` | notebook name or id to export |
| `export.outDir` | string | `./onenote-export` | `--out, -o` | output directory |
| `auth.clientId` | string | `$ONENOTE_CLIENT_ID` | `--client-id` | Entra app registration client id (empty = unset) |
| `export.all` | boolean | `false` | `--all` | export all notebooks (batch) into `<outDir>/<notebook>/` |
| `export.sections` | string[] | all | `--sections` | only these sections (ids or names, case-insensitive; also inside section groups) |
| `format.frontmatter` | boolean | `true` | `--frontmatter` / `--no-frontmatter` | YAML frontmatter (`title`, `created`, `modified`, `tags`) per page |
| `format.importYamlProperties` | boolean | `true` | — | on re-export, keep YAML properties already present in the existing file |
| `format.noteNameAsTitle` | boolean | `true` | — | use the note name as the page's `#` H1 title |
| `format.linkStyle` | `"relative"` \| `"wikilinks"` | `"relative"` | `--link-style` | internal `onenote:` page links → relative `.md` links or `[[Page Title]]` |
| `format.highlightStyle` | `"mark"` \| `"color"` | `"mark"` | `--highlight-style` | highlights as `==text==`, or keep the color as `<mark style="background-color:…">` |
| `export.onConflict` | `"skip"` \| `"overwrite"` \| `"rename"` \| `"update"` | `"skip"` | `--on-conflict` | what to do when an output file already exists (pages, images, attachments); `"update"` = overwrite only when the source is newer (pages use the source file's mtime / the Graph `lastModifiedDateTime`; without a source timestamp it skips) |
| `export.dryRun` | boolean | `false` | `--dry-run` | manifest + diff report, writes nothing |
| `format.codeLanguageDetection` | `"marked"` \| `"thorough"` \| `"aggressive"` \| `"off"` | `"marked"` | `--code-language-detection` | language tag on code via ML detection — renderer-identified fences (monospace/`<pre>`); `"thorough"` additionally tests whole plain-text segments (```` ```sql ````); `"aggressive"` = experimental, not recommended |
| `format.codeLanguageConfidence` | number 0–1 | `0.2` | `--code-language-confidence` | minimum detection confidence; use ≥ 0.5 with scope `aggressive` |
| `format.codeLanguageExclude` | string[] | `["markdown"]` | `--code-language-exclude` | languages never tagged (default excludes `markdown` — the tool outputs Markdown; `[]` re-enables) |
| `format.sqlDialects` | boolean | `false` | `--sql-dialects` / `--no-sql-dialects` | `sql` fences get a sub-dialect tag (`plsql`/`tsql`/…); off by default (Obsidian highlights only plain `sql`) |
| `debug.saveSourceHtmlFiles` | boolean or 1/0 | `false` | `--debug-source` | debug: write raw OneNote HTML per page to `_source/<page>.html` next to `_images`/`_attachments` |

Per-option details and examples: [settings.md](settings.md).

## Output structure

```
<outDir>/
└── <Notebook>/
    └── <Section>/                  # section groups nest as subfolders
        ├── Page.md                 # one file per page, with YAML frontmatter
        ├── Parent page/            # pages with subpages get a folder…
        │   ├── Parent page.md      #   …containing the parent page itself
        │   └── Subpage.md
        ├── _images/                # page images: <page>_<n>.<ext>
        └── _attachments/           # file attachments, referenced under "## Attachments"
```

- Page files start with a YAML frontmatter block (`title`, `created`,
  `modified`, `tags`) unless `frontmatter: false`, then the `#` title
  (`noteNameAsTitle`) and the converted body.
- Internal links to other pages are rewritten per `linkStyle`
  (`relative` → `[Target](../Section/Target.md)`, `wikilinks` → `[[Target]]`).
- Images render as `![](…)`; OneNote's OCR search text (the img alt) is kept
  in an invisible HTML comment on the same line —
  `![](…) <!-- onenote-image-alt: … -->` — so it stays searchable in the raw
  file without showing on the rendered page.
- A block pasted from a web page (OneNote marks it with a
  `<cite>From &lt;url&gt;</cite>`) is kept as **raw HTML** between
  `<!-- onenote-web-paste: url -->` / `<!-- /onenote-web-paste -->` markers,
  so the Markdown viewer renders it with its original colors. Script/style
  blocks, `on*=` handlers and `javascript:` URLs are stripped. Code-language
  detection never fences these regions in the `thorough`/`marked` scopes
  (only `aggressive` still tests them).
- `--all` / `"all": true` writes each notebook to `<outDir>/<notebook name>/`
  with a per-notebook header and one combined summary.

## Examples

Export one notebook with flags only:

```bash
ONENOTE_CLIENT_ID=<id> npm start -- export --notebook Work --out ./export
```

Everything via the settings file (`.onenote-convert-md.json`):

```json
{
  "notebook": "Work",
  "outDir": "./export",
  "sections": ["General", "Projects"],
  "linkStyle": "wikilinks",
  "highlightStyle": "color"
}
```

Batch-migrate all notebooks:

```bash
npm start -- export --all --out ./migration
# or in the settings file: { "all": true, "outDir": "./migration" }
```

Preview a run without writing anything (manifest + diff vs. the previous
export's history file):

```bash
npm start -- export --notebook Work --dry-run
# or in the settings file: { "notebook": "Work", "dryRun": true }
```

Safe re-runs: each export writes `.onenote-export.json` (sha1 per output
file) into the notebook's output folder; the next run reports
`N added, N changed, N unchanged, N removed`. Existing files are kept
unless you opt in: `"onConflict": "overwrite"` (or `"rename"` for
`<name>-2.md` side-by-side).

## Reliability notes

- Graph API calls (including downloads) retry on `429`/`5xx` up to 8 times
  with visible backoff (respecting `Retry-After`).
- A page that fails is **skipped with a warning** and counted in the final
  summary (`N page(s) FAILED`) instead of aborting the whole export.
- If an image download fails, the page keeps the original (authenticated)
  Graph URL — unless a previous export already saved that image slot as
  `_images/<page>_<n>.<ext>`; then the local file is referenced instead, so
  the picture still renders offline.
