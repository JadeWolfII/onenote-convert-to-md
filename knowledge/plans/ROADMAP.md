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
| 1 | `mvp-cli-export.md` | IN PROGRESS | MVP CLI: Graph OAuth auth, list notebooks, export a notebook to a Markdown tree with attachments | Scaffolded and implemented (zero-dep, Node 22.18+ runs TS directly); 18 tests pass. Next: manual end-to-end run against a real notebook once the Entra app registration exists |
| 2 | `vscode-extension-gui.md` | DRAFT | VS Code extension wrapping the core: sidebar notebook/section tree with checkboxes, sign-in, export with progress. v1 scope = export + section picker (user decision) | User approves the plan; then propose devDeps install (`typescript`, `@types/vscode`, `esbuild`) for approval and scaffold `vscode-extension/` |
| 3 | `export-quality-batch-export.md` | DRAFT | Follow-up: frontmatter, link styles (relative/`[[wiki]]`), section groups + subpages, dry-run, conflict policy, export history/diff, page filter, batch multi-notebook export with selection | User approves; core parts can start once #1 is validated, UI parts after #2. Same devDeps approval as #2 |

## Executed / archived (context only, no action)

- `used or old planned/` — superseded plans, kept for context
