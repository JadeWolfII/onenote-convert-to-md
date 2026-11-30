# onenote-convert-to-md roadmap — plan sequence and state

Single entry point for the planning state. Read at the start of every
session (per the project `AGENTS.md`). Update the state lines here whenever
a plan moves status — this file is the index, the plan docs are the detail
(one high-level line each, no duplication).

Statuses: DRAFT / APPROVED / IN PROGRESS / BLOCKED / DONE / DEFERRED /
OBSOLETE (archived into `used or old planned/`).

## Active

| # | Plan | Status | High-level | Next step |
|---|---|---|---|---|
| 1 | `vscode-extension-gui.md` | IN PROGRESS (approved 2026-11-30) | VS Code extension wrapping the core: sidebar notebook/section tree with checkboxes, sign-in, export with progress. v1 scope = export + section picker (user decision) | Scaffolded 2026-11-30 (`vscode-extension/`, devDeps installed, esbuild bundle + typecheck clean, core gained `sections` filter + `AbortSignal`). F5 launch validated by user 2026-11-30 (dev host starts, manifest clean after view-icon + activationEvents fixes). Next: full smoke run — sign in, tree loads, export one section |
| 2 | `export-quality-batch-export.md` | IN PROGRESS (approved 2026-11-30; core parts started) | Follow-up: frontmatter, link styles (relative/`[[wiki]]`), formatting fidelity (highlight/color/callout/sub-sup/indent), section groups, dry-run, conflict policy, export history/diff, page filter, batch multi-notebook export with selection (subpage nesting already done in the MVP: folder per parent page + same-named md, level probed via `$filter`) | Step 1 core done: section groups walked recursively (folders mirror nesting, validated against live API shape) + page `createdDateTime`/`lastModifiedDateTime` selected. Next: step 2 frontmatter + link styles |

MVP hardening done 2026-11-28: all Graph calls (incl. resource downloads) retry 429/5xx up to 8× with visible backoff (max of Retry-After and 2^n×2s, capped 120s); a failed page is skipped with a warning and counted (`errors`) instead of aborting the export; level probing skips sections without subpages; OneNote to-do checklists export as GFM task lists (`- [ ]`/`- [x]` via `data-tag`), nested lists fixed with recursive indentation, intentional leading line indentation preserved, list-continuation paragraphs rendered as indented lines under the list, OCR alt text ("Machine generated alternative text") dropped from images — 44 tests pass. 2026-11-29: nested to-do items indent by max 4 spaces per level (6 = code block under `- [ ] `, broke Obsidian nesting); intentional internal multi-space runs export as `&nbsp;` (renderers collapse plain spaces); explicit `<br/>` blank lines between paragraphs are preserved (not tightened away); `&nbsp;` alignment markers only outside indented code blocks (entities show literally there); `&#160;` indents/blank-line paragraphs survive as `&nbsp;`/blank lines; runs of indented code lines tighten into one code block; plain single-line paragraph runs tighten from 2+ (case_5, case-page: Enter-adjacent lines no longer get a blank line; explicit OneNote blank lines still preserved); &#xFFFC; soft line breaks render as real line breaks (case_7, UTC updates by case-author); multi-line table cells keep their line breaks as `<br>` (case_8, VSTS reports/Server); `<img>` nested directly in `<ul>` is rendered, not lost (case_9, case-page); links whose text equals the URL export as bare autolinks instead of `[url](url)` — 55 tests pass |

## Executed / archived (context only, no action)

- `used or old planned/mvp-cli-export.md` — **DONE** (archived 2026-11-28): MVP CLI shipped and validated on live exports — per-section `_images/<page>_<n>.<ext>` + `_attachments/`, sniffed extensions, `<object data-attachment>` support, `%20` links, `## Attachments` hoisting, titles, `---` block separators, tight lists; 33 tests pass. Remaining housekeeping: `npm install` typecheck (approval-gated) + GitHub repo per `docs/setup_github_repository.md`
