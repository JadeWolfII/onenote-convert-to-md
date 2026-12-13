# Plan: readable converter core (clean-code refactor)

Status: **DRAFT** (proposed 2026-12-12) — awaiting user approval.

## Overview

Refactor the converter core (`src/html-to-md.ts` 1,314 lines, `src/export.ts`
835 lines; follow-ups in the same plan: `src/code-lang.ts`, `src/local/mht.ts`,
`src/cli.ts`, smaller files) to be human-readable per clean-code conventions:
intention-revealing names, small single-purpose functions, the stepdown rule
(each file reads top-down: entry point first, callees one abstraction level
below), and comments that explain *why* (OneNote format quirks), not *what*.
File splits are allowed for oversized files (barrel `index` re-export so the
VS Code extension's imports stay compatible). **Behavior-preserving only**:
the 214/214 test suite must stay green at every step; no CLI flags, settings
keys, or exported signatures change.

Best-practice basis (looked up 2026-12-12): intention-revealing names +
types as documentation; stepdown rule / public-before-private ordering;
comments for rationale only; SRP + small functions; prefer pure functions;
linter/formatter for consistency.

## Steps

1. **Baseline**: run full suite (`npm test`, currently 214) + typecheck;
   snapshot current outputs — run `convert`/`local` over the saved real
   samples (`knowledge/temp/local_test_data/knowledge base.mht`,
   `_source` dumps) into `knowledge/temp/refactor-baseline/` so every later
   step can be diffed output-for-output.
2. **Split `html-to-md.ts`** into cohesive modules under `src/html-to-md/`
   (e.g. `parser.ts` — tolerant HTML parser + AST types, `text.ts` —
   normalizeText/escapeMd/wrap, `render-block.ts` — block renderers,
   `render-inline.ts`, `tables.ts`, `lists.ts`, `code.ts` — mono/fence
   handling, `cleanup.ts`), with `src/html-to-md.ts` kept as a barrel
   re-exporting the public API (`htmlToMd`, `mdLink`, …). Verify tests +
   `tsc --noEmit` after the split, before any renaming.
3. **Reorder per stepdown rule** within each module: exported entry points
   first, then their callees one level down; group related functions;
   public surface at top.
4. **Rename for intent**: intention-revealing function/variable names;
   no single-letter names outside tiny scopes; if a name needs a comment,
   rename instead.
5. **Extract small functions** where a function does more than one thing
   (name contains "and"/"or" test); keep pure where possible.
6. **Smart rewrites**: merge duplicated blocks into one well-named function
   (only truly identical copies or one obvious parameter apart — no
   force-fitting near-duplicates); simplify bloated blocks with early
   returns, guard clauses, extraction. Stop when a senior engineer would not
   call it overcomplicated.
7. **Dead code removal**: always remove code this refactor orphaned
   (unused imports/variables/functions); pre-existing dead code only when
   inside a block already being rewritten — verify "dead" by grep + tests,
   mention anything left in place.
8. **Comments pass**: delete what-restating comments, shorten verbose ones,
   keep/curate why-comments (OneNote quirks: `&#160;`, U+FFFC, layout tables,
   hanging indents, `data-tag` …). Move long format explanations to
   `knowledge/reference/` only if they outgrow a comment.
9. **Same treatment for `export.ts`**, then follow-ups: `code-lang.ts`,
   `local/mht.ts`, `cli.ts`, then the small files — one file per step, tests
   green + baseline diff clean after each.
10. **Verify extension still builds**: `cd vscode-extension && npm run
    compile` (esbuild bundle) + `tsc --noEmit`; package a `.vsix` only if the
    user asks.
11. **Bookkeeping**: update ROADMAP state line per step; journal session;
    update `knowledge/reference/commands.md` test count if it changes;
    `docs/` only if user-visible behavior changed (it must not).

The generic workflow (incl. smart rewrites and dead-code rules with
pitfalls) is captured in the skill `knowledge/skills/refactor-for-readability/` —
load it when executing this plan.

## Challenges & mitigations

- **Silent behavior drift** — mitigated by the baseline output snapshot and
  diffing after every step; 214 tests must stay green (no test edits unless
  the intended output changed — it must not here).
- **Barrel re-export churn in the extension** — keep `src/html-to-md.ts` as
  the single public entry; extension imports unchanged. Verify with the
  esbuild bundle.
- **Losing "why" knowledge in comments** — quirks comments are curated, not
  bulk-deleted; anything long moves to `knowledge/reference/`.
- **Merge-conflict surface for the user** — big diff, but no behavior
  change; user reviews file-by-file.

## Dependencies

- Node 22.18+ runs `.ts` directly (no build step) — already in place.
- Extension toolchain (`vscode-extension/node_modules`) for compile checks —
  already installed; root `npm install` stays approval-gated.
- Real sample data in `knowledge/temp/local_test_data/` for baseline diffs
  (gitignored scratch).

## Assumptions & validation

- The hand-rolled parser/renderer has no hidden ordering dependencies between
  top-level functions — validated by tests staying green after reordering.
- Exported API surface used by `vscode-extension/` is exactly what
  `src/html-to-md.ts` re-exports today — validated by extension
  `tsc --noEmit` + esbuild bundle after the split.
- "Readable" = the user's read; ambiguous naming choices get asked, not
  guessed.
