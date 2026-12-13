---
name: handle-export-discrepancy
description: Load when the user reports a new export discrepancy (a screenshot "case_N" where OneNote shows something the Markdown export / Obsidian does not) — diagnose from the page HTML, fix minimally, regression-test, and document the case.
user-invocable: true
---

# Handling a reported export discrepancy (case_N)

Workflow proven on the past reported cases:

1. **Get the facts**: note path, what OneNote shows vs. what the export shows
   (screenshots and real exports stay outside the public repo — the export
   under `export/` is gitignored; keep case details in the private journal).
2. **Get the page HTML**: check `knowledge/temp/*.html` for a saved live
   fetch; otherwise do a read-only `GET /me/onenote/pages/{id}/content`
   (`Accept: text/html`) and save it as `knowledge/temp/<page>-page.html`.
   If the cached token is 401, ask the user to run the CLI once or share the
   client id — do not guess without the HTML.
3. **Diagnose at byte level** (grep the HTML for `&#160;`, U+FFFC `&#xFFFC;`,
   `data-tag`, `margin-left`, `<ul>` nesting, literal spaces, …) and confirm
   the root cause in the HTML *before* coding.
4. **Reproduce in a test**: add a failing fixture to `tests/html-to-md.test.ts`
   (or `tests/export.test.ts`), then make the minimal fix in
   `src/html-to-md.ts` / `src/export.ts`. Match existing style; surgical diff.
5. **Regression-check the renderer**: diff old vs new output on ALL saved
   pages — `git show HEAD:src/html-to-md.ts > knowledge/temp/html-to-md-old.ts`
   (self-contained), run both over `knowledge/temp/*.html` with a scratch
   script in `knowledge/temp/`, and confirm only intended lines changed.
6. **Verify**: `node --test "tests/**/*.test.ts"` and typecheck via
   `vscode-extension/node_modules/.bin/tsc --noEmit -p tsconfig.json --typeRoots ./vscode-extension/node_modules/@types`.
7. **Document**: add a row to the README "Known limitations & reported
   discrepancies" table (fixed vs. known limitation); Graph-API limits go to
   `knowledge/reference/graph-html-limitations.md`, vault-side quirks to
   `knowledge/reference/obsidian-quirks.md`; follow
   `knowledge/prompts/known_limitations.md` for where each kind of limitation
   belongs; update the ROADMAP test count;
   append a journal session in `knowledge/journal/YYYY-MM-DD.md`.
8. **No guessing**: if the information is simply absent from the Graph HTML
   (e.g. tab-indent dropped, flat to-do paragraphs), record it as a known
   limitation — content-based heuristics corrupt other pages.
