---
name: implement-plan-step
description: Load when starting work on a ROADMAP plan step — implement the core change with tests, verify, then update the plan doc, ROADMAP and journal in the same session.
user-invocable: true
---

# Implementing a plan step

1. **Read first**: `knowledge/plans/ROADMAP.md` (statuses + next step), then
   the plan doc's relevant section in `knowledge/plans/<plan>.md`.
2. **Implement in `src/`**: minimum code, existing style, surgical diffs.
   Remove only what your change orphaned.
3. **Tests** (`tests/`, `node:test`): fixtures for the new behavior and its
   edge cases; update existing assertions only when the intended output
   changed. Run `node --test "tests/**/*.test.ts"`.
4. **Verify**: typecheck via
   `vscode-extension/node_modules/.bin/tsc --noEmit -p tsconfig.json --typeRoots ./vscode-extension/node_modules/@types`
   (root `npm install` is approval-gated). If the extension consumes the
   core, `cd vscode-extension && npm run compile`. For renderer changes, also
   do the old-vs-new diff on `knowledge/temp/*.html` (see
   `handle-export-discrepancy`).
5. **Bookkeeping in the same session** (never leave it stale):
   - mark the step done (with date) in the plan doc;
   - update the ROADMAP state line (status, next step, test count);
   - append a journal session to `knowledge/journal/YYYY-MM-DD.md`
     (what/why/decisions/blockers/next steps).
6. **If the step adds a user-facing option**: extend `ConfigFile` +
   `ExportOptions`, wire the CLI (`src/cli.ts`), the example
   `onenote-convert-md.example.json`, `docs/settings.md` and
   `knowledge/reference/configuration.md`.
7. **Never run git commits/pushes** — the user handles all git operations;
   leave changes in the working tree.
