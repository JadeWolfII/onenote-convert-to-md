# onenote-convert-to-md

Convert **OneNote notebooks to a Markdown file tree** — for people migrating
their notes out of OneNote (e.g. into Obsidian). Notebooks, sections, section
groups, pages and attachments are fetched via the Microsoft Graph API and
rendered as Markdown.

Comes in two forms sharing one zero-dependency core:

- **CLI** — `npm start -- …` (Node.js 22.18+, TypeScript sources run directly,
  no build step)
- **VS Code extension** — sidebar notebook/section picker with checkboxes,
  sign-in, export with progress, dry-run and conflict handling
  (`vscode-extension/`, also as `.vsix`)

**Note**: *The converter is still work in progress. Unfortunately onenote format is not really standardized, so this is a best-effort converter. Please keep in mind that your mileage may vary and that you may need to do some manual cleanup.*

## Features

- One `.md` per page: section folders mirror the notebook/section-group
  structure; a page with subpages becomes a folder with a same-named `.md`
- YAML frontmatter per page (`title`, `created`, `modified`, `tags`)
- Internal OneNote page links rewritten — relative `.md` links (default) or
  Obsidian `[[wikilinks]]`
- Rich formatting: headings, emphasis, task lists (`- [ ]`/`- [x]`), nested
  lists, tables (multi-line cells via `<br>`), images, attachments, code,
  highlights (`==text==` or color-preserving `<mark>`), text colors, callouts
  (`> [!NOTE]`), sub/superscript, indentation
- Images land in `_images/`, file attachments in `_attachments/` (hoisted
  under `## Attachments`); extensions sniffed from content. If a re-export
  can't download an image, the file a previous export saved is reused.
  OneNote's OCR search text on images is kept in an invisible HTML comment
  (`<!-- onenote-image-alt: … -->`), not in the visible alt text
- Code blocks get a language tag via ML detection (VS Code's own model),
  scopes `thorough` (default) / `marked` / `aggressive` / `off`; adjacent
  OneNote-marked code lines merge into one fence
- Web pages pasted into OneNote (the `From <url>` cite) are kept as raw HTML
  so the viewer renders them with original styling
- Offline `convert` command: convert one saved `_source/<page>.html` to
  Markdown with no Graph sign-in
- Safe re-runs: `onConflict` policy (`skip` default / `overwrite` / `rename`),
  `dryRun` manifest, and `.onenote-export.json` history with an
  added/changed/unchanged/removed diff report per run
- Batch export of all notebooks (`--all`), section filtering
- Resilient: Graph calls retry on 429/5xx with backoff; a failed page is
  skipped with a warning and counted, never aborting the export

## Quick start

Prerequisites: Node.js 22.18+ and a Microsoft Entra app registration with
the `Notes.Read` delegated permission — step-by-step (≈5 min, free) in
[`docs/setup_entra_app.md`](docs/setup_entra_app.md).

```bash
# list your notebooks
npm start -- list

# export one notebook (device-code sign-in on first run; the token is cached
# in ~/.onenote-convert-to-md/token.json)
ONENOTE_CLIENT_ID=<your-client-id> npm start -- export --notebook "My Notebook" --out ./export

# export everything, or preview a run without writing anything
npm start -- export --all --out ./migration
npm start -- export --notebook "My Notebook" --dry-run
```

Note the `--` after `npm start` — without it npm swallows the arguments.
All flags also accept `--flag=value`. Run the test suite with `npm test`.

## Configuration file

Instead of long flag lists, options can live in a JSON settings file — copy
[`onenote-convert-md.example.json`](onenote-convert-md.example.json) to
`.onenote-convert-md.json` in the working directory (or point `--config
<path>` at it). Precedence: **CLI flag > settings file > env var > default**.

| Setting | Values | Default | Meaning |
|---|---|---|---|
| `export.notebook` | name or id | — | notebook to export (not needed with `all`) |
| `export.outDir` | path | `./onenote-export` | output directory |
| `auth.clientId` | string | `$ONENOTE_CLIENT_ID` | Entra app registration client id (empty = unset) |
| `export.all` | boolean | `false` | export all notebooks (batch) into `<outDir>/<notebook>/` |
| `export.sections` | array of ids/names | all | only export these sections |
| `format.frontmatter` | boolean | `true` | YAML frontmatter per page |
| `format.importYamlProperties` | boolean | `true` | on re-export, keep YAML properties already in the existing file |
| `format.noteNameAsTitle` | boolean | `true` | use the note name as the page's `#` title |
| `format.linkStyle` | `relative` \| `wikilinks` | `relative` | internal page links → relative `.md` links or `[[Page Title]]` |
| `format.highlightStyle` | `mark` \| `color` | `mark` | highlights as `==text==` or `<mark style="background-color:…">` |
| `export.onConflict` | `skip` \| `overwrite` \| `rename` | `skip` | what to do when an output file already exists |
| `export.dryRun` | boolean | `false` | manifest + diff report, writes nothing |
| `format.codeLanguageDetection` | `marked` \| `thorough` \| `aggressive` \| `off` | `marked` | tag code with the detected language (monospace/`<pre>` fences; `thorough` also whole plain-text segments, ```` ```sql ````); `aggressive` = experimental |
| `format.codeLanguageConfidence` | number 0–1 | `0.2` | minimum detection confidence for a language tag |
| `format.codeLanguageExclude` | array of languages | `["markdown"]` | languages never tagged (never `markdown` by default) |
| `format.sqlDialects` | boolean | `false` | `sql` fences get sub-dialect tags (`plsql`/`tsql`/…); off by default (Obsidian-safe) |
| `debug.saveSourceHtmlFiles` | boolean or 1/0 | `false` | save raw OneNote HTML per page to `_source/` for debugging |
| `convert.outToSourceParent` | boolean | `false` | `convert`: write the .md next to `_source/` (the original note's place) |

Full reference: [`docs/usage.md`](docs/usage.md) (usage guide),
[`docs/settings.md`](docs/settings.md) (per-option details).

Offline, without any sign-in, locally saved OneNote files convert with the
`local` command — web archives (`.mht` / `.mhtml`), `.one` section files (e.g.
from the automatic-backup folder) and `.onepkg` packages ("Save As →
Package") — see [`docs/local_files.md`](docs/local_files.md).

## VS Code extension

`vscode-extension/` wraps the same core: sidebar tree of
notebooks → section groups → sections with checkboxes (notebook-level too),
device-code sign-in sharing the CLI's token cache, **Export selected…** /
**Dry run selected…** / **Filter pages…** commands plus title-bar buttons and
per-item right-click actions, progress with cancellation, and the export
history diff in the output channel. Build a package with
`cd vscode-extension && npm run package` (`.vsix`); setup, F5 dev host and
marketplace publishing are documented in
[`docs/vscode_extension.md`](docs/vscode_extension.md).

## Known limitations

Mostly limits of what the Graph API serializes into page HTML (details in
`knowledge/reference/graph-html-limitations.md`):

- Tab-indented plain paragraphs lose their indent (only literal spaces and
  `&#160;` survive; block-level indents are kept)
- Tab-indented to-do *paragraphs* export flat — real nested `<ul>` lists
  export correctly
- Page `level`/`order` are not serialized for consumer accounts; subpage
  levels are probed server-side instead
- Visual-only layout (floating text boxes, absolute positioning) exports as
  separated blocks
- Local `.mht` imports are flat: a whole-notebook web archive contains no
  section/subpage hierarchy (only the page titles in navigation order), so
  all pages land in one `<out>/<fileBase>/` folder — use a `.one` backup
  folder or a `.onepkg` package instead to get one folder per section
  (details in `docs/local_files.md`)

## Development

- `npm test` — `node:test` suite (241 tests), no build step
- `src/` — converter core (`graph/` client+auth, `export.ts`,
  `html-to-md.ts`, `frontmatter.ts`, `config.ts`, `args.ts`, `cli.ts`)
- `tests/`, `docs/`, `vscode-extension/`, `knowledge/` (AI workspace:
  skills, prompts, plans, reference, journal)
- TypeScript strict, zero runtime dependencies; type-check with the
  extension's toolchain (see `knowledge/reference/commands.md`)

## Repository

Release notes: [CHANGELOG.md](CHANGELOG.md).

<https://github.com/JadeWolfII/onenote-convert-to-md>

## Buy me a coffee

If you find this tool useful and made your life a little easier and you want to thank me, you can do so here:

[Buy me a coffee! ☕](https://www.buymeacoffee.com/jadewolfii)