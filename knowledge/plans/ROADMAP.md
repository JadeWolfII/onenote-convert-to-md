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
| 1 | `vscode-extension-gui.md` | DRAFT | VS Code extension wrapping the core: sidebar notebook/section tree with checkboxes, sign-in, export with progress. v1 scope = export + section picker (user decision) | User approves the plan; then propose devDeps install (`typescript`, `@types/vscode`, `esbuild`) for approval and scaffold `vscode-extension/` |
| 2 | `export-quality-batch-export.md` | DRAFT | Follow-up: frontmatter, link styles (relative/`[[wiki]]`), formatting fidelity (highlight/color/callout/sub-sup/indent), section groups, dry-run, conflict policy, export history/diff, page filter, batch multi-notebook export with selection (subpage nesting already done in the MVP: folder per parent page + same-named md, level probed via `$filter`) | User approves; core parts can start now (MVP validated), UI parts after #1. Same devDeps approval as #1 |

MVP hardening done 2026-11-28: all Graph calls (incl. resource downloads) retry 429/5xx up to 8× with visible backoff (max of Retry-After and 2^n×2s, capped 120s); a failed page is skipped with a warning and counted (`errors`) instead of aborting the export; level probing skips sections without subpages; OneNote to-do checklists export as GFM task lists (`- [ ]`/`- [x]` via `data-tag`), nested lists fixed with recursive indentation, intentional leading line indentation preserved, list-continuation paragraphs rendered as indented lines under the list, OCR alt text ("Machine generated alternative text") dropped from images — 44 tests pass |

## Executed / archived (context only, no action)

- `used or old planned/mvp-cli-export.md` — **DONE** (archived 2026-11-28): MVP CLI shipped and validated on live exports — per-section `_images/<page>_<n>.<ext>` + `_attachments/`, sniffed extensions, `<object data-attachment>` support, `%20` links, `## Attachments` hoisting, titles, `---` block separators, tight lists; 33 tests pass. Remaining housekeeping: `npm install` typecheck (approval-gated) + GitHub repo per `docs/setup_github_repository.md`
