# Plan: export quality, safety/usability and batch export (export-quality-batch-export)

Status: IN PROGRESS — scoped with the user on 2026-11-27, approved 2026-11-30;
step 1 (core structure fidelity) started and done: section groups walked
recursively + page timestamps selected. Follow-up to
`vscode-extension-gui.md` (plan #2): everything here builds on the MVP core
(plan #1) and lands in the same core + extension.

Scope agreed with the user:
- **Export quality (all):** YAML frontmatter per page, link style
  (relative vs `[[wiki-links]]`), subpage hierarchy preserved, section
  groups walked recursively.
- **Safety/usability (all):** dry-run report, conflict policy on existing
  files, export history with diff report, page search/filter in the tree.
- **Batch export:** export several notebooks in one run, with a picker for
  which ones.
- Explicitly still out of scope: per-page webview preview, marketplace
  publishing.

## Overview

Turn the exporter from "dump a notebook" into a migration-grade tool:
faithful structure (section groups, subpages), portable output (frontmatter,
link styles), and safe re-runs (dry-run, conflicts, history), plus
multi-notebook batch export. Core changes live in `src/` and stay
unit-tested; the VS Code extension exposes them via settings, tree
checkboxes and commands; the CLI gets matching flags.

## Step-by-step

1. **Core: structure fidelity**
   - ~~Walk section groups recursively~~ **done 2026-11-30**:
     `OneNoteApi` gained `listSectionGroups` / `listChildSectionGroups` /
     `listSectionsInGroup`; `exportNotebook` walks them recursively and the
     output folders mirror the group nesting (names deduped per directory,
     sections deduped by id). API shape validated live on the Work notebook
     (`/notebooks/{id}/sectionGroups`, `/sectionGroups/{id}/sections`,
     `/sectionGroups/{id}/sectionGroups` all work; the user's notebooks are
     currently all flat). Tests: nested-group fixture in `export.test.ts`,
     endpoint/URL test in `client.test.ts`.
   - ~~Preserve subpages~~ **done in the MVP (2026-11-28)**: pages nest via
     the page `level` — a page with subpages becomes a folder with a
     same-named `<page>.md` inside (`General/Basic info/Basic info.md`,
     `…/Git.md`). Gotcha found on live data: for consumer (MSA) accounts
     Graph never serializes `level`/`order` in page responses, but
     `$filter=level eq N` works server-side — `listPages` probes levels
     1..10 and fills `level` in. Validated on the real Work notebook.
   - ~~Extend `listPages` `$select` with `createdDateTime,lastModifiedDateTime`~~
     **done 2026-11-30** (`$select=id,title,createdDateTime,lastModifiedDateTime`;
     `PageMeta` carries both; verified live that Graph returns them).
   - Tests: fake API with nested groups + leveled pages → expected tree.
2. **Core: frontmatter + links**
   - ~~YAML frontmatter per page (hand-rolled emitter, no yaml dep)~~ **done 2026-12-01**:
     `title`, `created`, `modified`, `tags` (extracted from page HTML where
     OneNote marks them — `data-tag` attributes minus to-do checkboxes).
     Default **on** (`ExportOptions.frontmatter`, `false` opts out).
   - ~~Link styles~~ **done 2026-12-01**: `exportNotebook` now plans the whole
     output tree in a first pass (same name-dedupe order as the write pass)
     and builds a page-id → output-path map keyed by the Graph id and the
     `page-id={GUID}` from `links.oneNoteClientUrl.href` (pages `$select`
     gained `links`); internal `onenote:` links are rewritten during
     rendering — `relative` (default): `[text](../Section/Page%20Name.md)`;
     `wikilinks`: `[[Page Title]]` / `[[Page Title|alias]]`. Unmappable
     `onenote:` links and web links are left as-is.
   - Tests: fixtures for frontmatter escaping, id→path rewriting, wiki-link
     style, unknown links untouched (64 tests pass).
2b. **Core: formatting fidelity** (added 2026-11-28 with the user — current
    renderer covers headings, bold/italic/underline/strike (tags + CSS),
    links, images, lists incl. task lists, tables, blockquote, code, hr;
    OneNote extras to map) — **done 2026-12-01**:
   - ~~Highlight (`background-color` on spans)~~ → `==text==` (default
     backgrounds white/transparent/none ignored).
   - ~~Text color (`color:`)~~ → `<span style="color:…">` passthrough, except
     the "automatic" defaults OneNote serializes everywhere (`#000`, black,
     `#222222`, rgb(0,0,0), rgb(34,34,34)) — skipped to avoid noise.
   - ~~Callout/note boxes (backgrounded divs/p)~~ → Obsidian callout
     `> [!NOTE]` with each paragraph line `> `-prefixed.
   - ~~Sub/superscript~~ → `<sub>`/`<sup>` via tags or
     `vertical-align: super|sub`.
   - ~~Indentation~~ → block `margin-left` indents the block's lines with
     `&nbsp;&nbsp;` per level (36pt/level, capped at 4) — visible indent that
     is not a code block. (Graph still drops tab indents on plain paragraphs.)
   - ~~Equations (OMML)~~ → OMML markup skipped (namespaced `m:*` tags parse
     as `m`; closing tags now match across the `:`), the equation's `<img>`
     keeps flowing through the image pipeline.
   - Validated against the 7 saved real page HTMLs: only the intended color
     spans changed (5/7 byte-identical); 71 tests pass.
   - Tests: HTML fixtures per mapping.
3. **Core: export options + history**
   - `exportNotebook` options object: `frontmatter?: boolean`,
     `linkStyle?: "relative" | "wikilinks"`, `onConflict?: "skip" |
     "overwrite" | "rename"` (default `skip` + report), `sections?: string[]`
     (from plan #2), `dryRun?: boolean`, `signal?: AbortSignal`.
   - `dryRun` returns a manifest (sections, pages, attachments with sizes)
     without writing anything.
   - History: write `.onenote-export.json` into the notebook output dir
     (notebook id, timestamp, per-file sha1 via `node:crypto`); on re-export,
     diff against it and report added/changed/unchanged.
   - Tests: conflict policies, dry-run writes nothing, manifest diff.
4. **Core: batch export** — `exportNotebooks(api, { notebooks: string[],
   outDir, ...options })` looping `exportNotebook` per notebook into
   `<out>/<notebook>/`, sequential, with combined progress callback and
   cancellation.
5. **CLI flags / settings file** — a JSON settings file
   (`.onenote-convert-md.json` in the cwd, or `--config <path>`; example at
   `onenote-convert-md.example.json`) is **done 2026-12-01** (`src/config.ts`;
   CLI flags > file > defaults; unknown/wrong keys warned and ignored):
   `notebook`, `outDir`, `clientId`, `all` (`--all` batch loop in the CLI),
   `sections`, `frontmatter`, `importYamlProperties` (default true — re-export
   keeps YAML properties of the existing file, managed keys recomputed),
   `noteNameAsTitle` (default true — note name becomes the `#` title),
   `linkStyle`, `highlightStyle` (`mark` = `==text==`, `color` =
   `<mark style="background-color:…">` keeping the highlight color),
   `onConflict`, `dryRun`. Remaining CLI flags: `--sections`,
   `--frontmatter/--no-frontmatter`, `--link-style`, `--on-conflict`,
   `--dry-run` — thin mappings onto the core options.
6. **Extension UI**
   - Settings: `onenoteConvert.clientId` (exists), `linkStyle`,
     `frontmatter`, `onConflict`, `defaultOutDir`.
   - Tree: checkboxes on notebooks too (tri-state) for batch selection;
     "Export selected notebooks/sections…" command; page filter input
     ("Filter pages…" command filters tree items by title client-side).
   - "Dry run…" command shows the manifest in a read-only document.
   - Conflict policy: per-run QuickPick if not set in settings.
   - After export, the history diff (added/changed/unchanged) goes to the
     output channel; long batch runs use `withProgress` + cancellation.
7. **Docs** — `docs/settings.md` **done 2026-12-01** (settings file, all keys
   with defaults, CLI flags, precedence, validation, examples; linked from
   README and `docs/README.md`). Remaining: extend `docs/vscode_extension.md`
   and README with the history file format once step 3 lands.
8. **Validate** — F5 walkthrough on a real notebook with section groups,
   subpages, tags and cross-page links; CLI `--dry-run` and re-export diff.

## Challenges and how to address them

- **Two-pass export for link rewriting** — list all pages up front, compute
  the id→path map, then fetch/convert page HTML. Memory is fine (metadata
  only).
- **`onenote:` internal links may not map to page ids reliably** — pragmatic
  fallback: leave the original href; validate against a real notebook and
  improve the mapping only if the data supports it.
- **Tags/levels in page HTML vs Graph metadata** — `level` and timestamps
  come from the pages listing; tags are HTML-only. Validate both on a real
  notebook before finalizing extraction.
- **YAML without a dependency** — tiny emitter that quotes strings safely;
  no parser needed (we only write).
- **Manifest file collisions** — fixed name `.onenote-export.json`; the
  conflict policy applies to it like any other file.
- **Batch progress/cancellation** — sequential per notebook, `withProgress`
  reports notebook + page counts; `AbortSignal` threaded through fetches.
- **npm install still approval-gated** — same devDeps proposal as plan #2
  covers this plan; no new runtime dependencies (`node:crypto` for hashes).

## Dependencies and how to manage them

- Core: zero new runtime deps (`node:crypto`, `node:fs` only). Tests with
  `node:test` as before.
- Extension: same devDeps as plan #2 (`typescript`, `@types/vscode`,
  `esbuild`, …) — one approval covers both plans.
- Reuses plan #2's auth/token cache and plan #1's Graph client
  (pagination/retry).
- VS Code APIs: `TreeItem.checkboxState`, `workspaceState`, `QuickPick`,
  `withProgress`, output channel — all stable, no webview needed.

## Assumptions and how to validate them

- Graph page resource exposes `level` and timestamps via `$select` — validate
  against a real notebook's pages listing.
- Section groups nest and sections can live inside them — validate with
  `GET /notebooks/{id}/sectionGroups` on a real notebook.
- OneNote tags are identifiable in page HTML — validate on a tagged page.
- Internal page links can be mapped to page ids often enough to be worth
  rewriting — validate on a notebook with cross-page links; otherwise keep
  original hrefs.
- Users re-export during migration, so history/diff is useful — validate by
  doing two real exports and reading the diff report.
- Default conflict policy `skip` + report is the safe choice — confirm with
  the user during implementation; GUI offers a per-run override anyway.
