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
5. **Smart rewrites**: merge duplicated blocks into one well-named function
   (only when the copies are truly identical or differ in one obvious
   parameter — don't force-fit near-duplicates), and simplify bloated
   blocks: early returns instead of nested ifs, guard clauses, extract
   loop bodies, replace conditionals with polymorphism-free simple maps/
   lookups where it reads better. Simplify until a senior engineer would
   not call it overcomplicated — then stop.
6. **Dead code removal**: remove code your refactor orphaned (unused
   imports/variables/functions it made unreachable) — always. For
   *pre-existing* dead code, remove it only when the user asked for dead
   code cleanup or it sits inside a block you are already rewriting;
   verify "dead" by grep for usages + the test suite, and mention anything
   left in place rather than deleting it silently.
7. **Performance review — always question it**: even when the goal is
   readability, look for obvious wins (accidental O(n²) scans, repeated
   regex work in loops, re-reading files, serial awaits that could be
   parallel, unbounded string concatenation in a loop). Fix only clear,
   safe wins; measure before/after when in doubt (a quick timed run on a
   real sample). If nothing is found, say so explicitly in the journal —
   "no performance issue found" is a valid result, not a failure.
8. **Comments pass**: delete what-restating comments, shorten verbose ones,
   keep why-comments (format quirks, non-obvious constraints). Move long
   explanations to `knowledge/reference/` docs, don't leave them inline.
9. **Verify after every file**: full test suite green (no test edits unless
   intended output changed), typecheck, and diff outputs vs. the baseline —
   only intended lines may differ (ideally none).
10. **If the project has a bundled consumer** (e.g. a VS Code extension over
   the core): verify its compile/bundle still works after the split.
11. **Bookkeeping in the same session**: update the plan doc + ROADMAP state
    line per step, journal session, and reference docs (test counts) if they
    changed. Never run git commits — the user handles git.

## Pitfalls

- Silent behavior drift — always diff against the baseline snapshot.
- Losing "why" knowledge — curate quirks comments, don't bulk-delete.
- Barrel churn — keep one public entry file; consumers' imports unchanged.
- Over-merging duplicates — near-duplicates that differ in more than one
  parameter are not duplicates; forcing them together hurts readability.
- Deleting "dead" code that isn't — always verify with grep + tests first;
  when in doubt, leave it and mention it.
