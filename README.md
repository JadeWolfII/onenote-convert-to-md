# onenote-convert-to-md

CLI tool that converts OneNote notebooks into Markdown files — for people
migrating their notes out of OneNote. Notebooks, sections, pages and
attachments are fetched via the Microsoft Graph API and rendered as a
Markdown file tree.

## Tech stack

- TypeScript (strict mode), Node.js 22.18+ (runs the `.ts` sources directly,
  no build step, zero runtime dependencies)
- Microsoft Graph API (OAuth device-code flow) for OneNote data — `Notes.Read` permission
- `node:test` for tests; conventional commits

## Repository

- GitHub: not created yet — create and wire up per `docs/setup_github_repository.md`

## Layout

- `src/` — converter core (Graph client, OneNote model, Markdown renderer)
  and CLI entry
- `vscode-extension/` — VS Code extension wrapping the core (sidebar section
  picker + export); see `docs/vscode_extension.md`
- `tests/` — tests
- `docs/` — human-facing documentation
- `knowledge/` — AI workspace knowledge (skills, prompts, plans, reference,
  architecture, journal); see `knowledge/README.md`

## Known limitations & reported discrepancies

Discrepancies found while comparing real exports against OneNote/Obsidian
screenshots (case_2 … case_6; screenshots live outside this repo, the notes
are under `export/`). Fixed items are covered by regression tests; the rest
are limits of what the Graph API serializes or of the Obsidian theme — detail
in `knowledge/reference/graph-html-limitations.md` and
`knowledge/reference/obsidian-quirks.md`.

| Case | Note | Discrepancy | Status |
|---|---|---|---|
| case_2 | Notebook/Knowledge base/… "From imperial to metric" | `&nbsp;` entities showed literally inside indented code blocks | fixed — entities reverted to plain spaces on code-block lines |
| case_3 | Notebook/General/Basic info | `&#160;`-encoded indents and blank lines (SSID block) lost | fixed — survive as `&nbsp;` / blank lines |
| case_4 | "From imperial to metric" | consecutive code lines exported as separate blocks with gaps | fixed — runs of indented lines tighten into one code block |
| case_5 | Notebook/General/case-page | blank line inserted between Enter-adjacent lines | fixed — plain paragraph runs of 2+ tighten; explicit blank lines kept |
| case_6 | Notebook/Tasks/New naming problems | to-do sub-items (DEV/PROD under MNI/Panka) exported flat | **known limitation** — Graph drops the level of tab-indented to-do paragraphs (no indent info in the HTML at all); real `<ul>` nesting exports correctly |
| case_7 | Notebook/Webreports/UTC updates by case-author | code exported as one long line with `￼` object-placeholder glyphs | fixed — OneNote's soft line breaks (`&#xFFFC;`/U+FFFC) now render as real line breaks; `&#160;` indents survive as `&nbsp;` |
| case_8 | Notebook/VSTS reports/Server | multi-line table cell exported as one wrapped line — line breaks between entries lost | fixed — cell lines are joined with `<br>`, which Obsidian renders as a line break inside the pipe-table cell |
| case_9 | Notebook/Projects/case-page/case-page | pasted image missing from the export (file downloaded to `_images/` but never referenced) | fixed — OneNote nests the `<img>` directly inside `<ul>`; non-`<li>` list children are now rendered in place |
| case_9 follow-up | Notebook/Projects/case-page/case-page ("From" line) | link rendered as noisy `[url](url)` when the link text is the URL itself | fixed — bare URL emitted; with the surrounding `From <…>` it is a CommonMark autolink, clickable in Obsidian |
| — | Notebook/General/Connections | leading paragraph Tab-indent not exported | **known limitation** — same Graph gap (only literal spaces/`&#160;` survive) |
| — | any table | no outer border in Obsidian | not the converter — the Minimal theme's CSS (snippet in `knowledge/reference/obsidian-quirks.md`) |

## Getting started

Prerequisites: Node.js 22.18+, a Microsoft Entra app registration with the
`Notes.Read` permission (step-by-step guide in `docs/setup_entra_app.md`).

Run (no build step needed — Node runs the TypeScript directly; the `--` after
`npm start` is required so npm forwards the arguments to the CLI):

- `npm start -- list` — list your OneNote notebooks
- `npm start -- export --notebook <name|id> --out ./export` — export one notebook
- `npm test` — run the test suite
- `npm install && npm run typecheck` — optional, type-checks with `tsc`

Set the app registration's client id via `--client-id` or the
`ONENOTE_CLIENT_ID` environment variable. The first run opens a device-code
sign-in; the token is cached in `~/.onenote-convert-to-md/token.json`.
Full usage guide (commands, settings file, all options, output structure):
[docs/usage.md](docs/usage.md).

## Configuration file

Instead of long flag lists, options can live in a JSON settings file —
copy `onenote-convert-md.example.json` to `.onenote-convert-md.json` in the
working directory (or point `--config <path>` at it). CLI flags override the
file; built-in defaults apply last. Full reference: [docs/settings.md](docs/settings.md).

| Setting | Values | Default | Meaning |
|---|---|---|---|
| `notebook` | name or id | — | notebook to export (not needed with `all`) |
| `outDir` | path | `./onenote-export` | output directory |
| `clientId` | string | `$ONENOTE_CLIENT_ID` | Entra app registration client id (empty = unset) |
| `all` | boolean | `false` | export all notebooks (batch), like `--all` |
| `sections` | array of ids/names | all | only export these sections |
| `frontmatter` | boolean | `true` | YAML frontmatter (title, created, modified, tags) per page |
| `importYamlProperties` | boolean | `true` | on re-export, keep YAML properties already in the existing file (title/created/modified/tags are recomputed) |
| `noteNameAsTitle` | boolean | `true` | use the note name as the page's `#` title |
| `linkStyle` | `relative` \| `wikilinks` | `relative` | internal `onenote:` page links → relative .md links or `[[Page Title]]` |
| `highlightStyle` | `mark` \| `color` | `mark` | highlights as `==text==`, or keep the color as `<mark style="background-color:…">` |
| `onConflict` | `skip` \| `overwrite` \| `rename` | `skip` | what to do when an output file already exists |
| `dryRun` | boolean | `false` | report what would be exported, write nothing |

Unknown keys or wrong-typed values are reported as warnings and ignored.

Every export also writes `.onenote-export.json` into the notebook's output
folder (sha1 per output file); re-runs report
`N added, N changed, N unchanged, N removed` against it. Use
`--dry-run` / `"dryRun": true` for a manifest + diff without writing
anything. Details: [docs/usage.md](docs/usage.md), [docs/settings.md](docs/settings.md).
