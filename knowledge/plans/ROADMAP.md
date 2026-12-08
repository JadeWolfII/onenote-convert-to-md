# onenote-convert-to-md roadmap — plan sequence and state

Single entry point for the planning state. Read at the start of every
session (per the project `AGENTS.md`). Update the state lines here whenever
a plan moves status — this file is the index, the plan docs are the detail
(one high-level line each, no duplication).

Statuses: DRAFT / APPROVED / IN PROGRESS / BLOCKED / DONE / DEFERRED /
OBSOLETE (archived into `used or old planned/`).

## Active

- `local-onenote-files.md` — **DRAFT** (proposed 2026-12-03): convert locally
  saved OneNote files (`.mht` web-archive exports, `.one` section/backup
  files via OLE) to Markdown without Graph sign-in — new `local` CLI
  subcommand, `.mht` importer reusing `html-to-md.ts`, `.one` importer with
  a OneNote-XML → MD mapper, shared output writer, extension "Import local
  file…" later. Next step: spike on real sample files (ask user for a
  `.mht` and a `.one`), then approve.
All earlier plans are DONE and archived (see below). New work starts
with a new plan written per `../prompts/planning_rule.md`.

## Executed / archived (context only, no action)

- `used or old planned/config-groups.md` — **DONE** (archived 2026-12-05):
  settings file regrouped into `auth` / `export` / `format` / `debug` / `convert`
  categories; `debugSource` renamed to `debug.saveSourceHtmlFiles`. Legacy flat
  keys still parse (renamed key warns "moved"); grouped key wins on conflict.
  Internal ConfigFile stays flat — cli.ts/export.ts untouched, CLI flags unchanged.
  153 tests pass.
- `used or old planned/local-source-convert.md` — **DONE** (archived
  2026-12-05): `convert` CLI subcommand converts ONE stored source file
  (`_source/<page>.html` from `debugSource`, or any saved OneNote page HTML)
  to Markdown with NO Graph call / sign-in — `--source <file.html>
  [--out <file.md|dir>]`, default output next to the source; new
  `src/local-convert.ts` (`convertSourceHtml`: htmlToMd → code-lang post-pass
  → title → frontmatter; images/attachments keep original src/href, onenote:
  links untouched). For fast dev iteration on the HTML→MD conversion.
  148 tests pass.
- `used or old planned/debug-source-html.md` — **DONE** (archived
  2026-12-04): `debugSource` setting / `--debug-source` flag writes each
  page's raw OneNote HTML to `<pageDir>/_source/<pageBase>.html` (next to
  `_images`/`_attachments`); dry-run manifest lists them as `kind: "source"`.
  For inspecting real source when export output looks wrong.
- `used or old planned/mvp-cli-export.md` — **DONE** (archived 2026-11-28): MVP CLI shipped and validated on live exports — per-section `_images/<page>_<n>.<ext>` + `_attachments/`, sniffed extensions, `<object data-attachment>` support, `%20` links, `## Attachments` hoisting, titles, `---` block separators, tight lists; 33 tests pass. Housekeeping closed 2026-12-02: GitHub repo exists (`github.com/JadeWolfII/onenote-convert-to-md`).
- `used or old planned/vscode-extension-gui.md` — **DONE** (archived 2026-12-02): VS Code extension shipped and validated — sidebar notebook/section tree with checkboxes (notebook-level too), sign-in (shared token cache), Export/Dry-run/Filter commands + title-bar buttons + per-item context actions, `withProgress` + cancellation, settings (`onenoteConvert.clientId`/`linkStyle`/`highlightStyle`/`frontmatter`/`onConflict`/`defaultOutDir`), conflict QuickPick, history diff in the output channel. Flatpak F5 build-task fallbacks (npm → `/run/host` node with `LD_LIBRARY_PATH`) documented in `docs/vscode_extension.md`. User confirmed live export + dry-run from the dev host 2026-12-02. `.vsix` packaging (`npm run package` in `vscode-extension/`) + marketplace deploy manual in `docs/vscode_extension.md`.
- `used or old planned/code-language-detection.md` — **DONE** (archived
  2026-12-04): code blocks (monospace-font spans → fenced blocks / inline
  backticks in `html-to-md.ts`, `<pre>`, indented runs) get ML language tags
  on the fence via `@vscode/vscode-languagedetection` (first runtime dep —
  self-contained, tfjs bundled, ~1.8 MB, no transitive deps; the
  vendored-model variant was infeasible because the published model is a TF
  graph, not portable data). Settings `codeLanguageDetection`
  (`divs`/`blocks`/`all`/`off` — `divs` default since 2026-12-06: fences plus
  whole plain-text divs tested as one snippet by the model; renderer-side
  whole-div heuristic removed) + `codeLanguageConfidence` (default 0.2, calibrated:
  real code top-1 0.25–0.96, prose ≤ 0.05); CLI flags + settings file + docs;
  139 tests pass, incl. SQL sub-dialect refinement (`sql` → `plsql`/`tsql`/
  `psql`/`mysql`/`sqlite` via ≥2-signal keyword scoring, markdown excluded by default) added 2026-12-04
  after user feedback that generic `sql` tags were not useful. Follow-ups
  both closed in the VS Code extension in 0.1.4 (2026-12-08): the
  code-language settings are exposed (`onenoteConvert.codeLanguage*`,
  `sqlDialects`) and the detection model files ship in the .vsix
  (`@vscode/vscode-languagedetection` as a runtime dependency) — detection
  works inside the extension, no more bare-fence degradation.
- `used or old planned/export-quality-batch-export.md` — **DONE** (archived 2026-12-02): frontmatter, link styles (relative/`[[wikilinks]]`), formatting fidelity (highlight/color/callout/sub-sup/indent/OMML), section groups, subpages, dry-run manifest, `onConflict` (skip/overwrite/rename), `.onenote-export.json` history + diff, page filter, batch `exportNotebooks`, settings file with all 12 keys enforced, full CLI flag set, extension UI — 104 tests pass, validated live 2026-12-02.

MVP hardening 2026-11-28…29 (regression history, cases 2–9): retries with
backoff on 429/5xx, failed pages skipped + counted, GFM task lists, nested
list indentation, `&nbsp;` alignment markers, explicit blank lines kept,
`&#xFFFC;` soft line breaks, `<br>` in table cells, `<img>` in `<ul>`
rendered, bare-URL autolinks — 55 tests then; 104 as of 2026-12-02.
