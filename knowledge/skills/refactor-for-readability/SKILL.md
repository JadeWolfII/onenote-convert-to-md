---
name: refactor-for-readability
description: Load when the user wants a clean-code readability refactor of existing code — behavior-preserving renaming, stepdown ordering, small-function extraction, why-only comments, optional file splits with a barrel re-export, verified by tests and baseline output diffs.
user-invocable: true
---

# Refactoring for readability (clean code, behavior-preserving)

Use when the user says the code is hard to read and wants a clean-code
pass. Confirm scope/depth/ordering/comment policy with the user first if not
stated (typical answers: biggest/most-touched files first; in-place or file
splits with barrel; stepdown ordering; keep-why/drop-what comments).

Best practices: intention-revealing names (rename instead of commenting),
types as documentation, stepdown rule (each file reads top-down — entry
point first, callees one abstraction level below), small single-purpose
functions, prefer pure functions, comments explain *why* not *what*.

## Workflow

1. **Baseline first**: run the full test suite and typecheck; snapshot
   current outputs on real/saved samples (scratch dir, e.g.
   `knowledge/temp/refactor-baseline/`) so every later step can be diffed
   output-for-output. Refactors must never change behavior.
2. **Split oversized files** (if allowed) into cohesive modules, keeping
   the original file as a barrel re-export so external imports don't change.
   Tests green + typecheck after the split, before any renaming.
3. **Reorder per stepdown rule** within each file/module.
4. **Rename for intent**; extract small functions where a name contains
   "and"/"or" (two responsibilities).
5. **Comments pass**: delete what-restating comments, shorten verbose ones,
   keep why-comments (format quirks, non-obvious constraints). Move long
   explanations to `knowledge/reference/` docs, don't leave them inline.
6. **Verify after every file**: full test suite green (no test edits unless
   intended output changed), typecheck, and diff outputs vs. the baseline —
   only intended lines may differ (ideally none).
7. **If the project has a bundled consumer** (e.g. a VS Code extension over
   the core): verify its compile/bundle still works after the split.
8. **Bookkeeping in the same session**: update the plan doc + ROADMAP state
   line per step, journal session, and reference docs (test counts) if they
   changed. Never run git commits — the user handles git.

## Pitfalls

- Silent behavior drift — always diff against the baseline snapshot.
- Losing "why" knowledge — curate quirks comments, don't bulk-delete.
- Barrel churn — keep one public entry file; consumers' imports unchanged.
