---
name: offline-convert-debugging
description: Load when the user reports a wrong Markdown conversion for a note whose raw HTML was already saved (a _source/<page>.html dump from debug.saveSourceHtmlFiles / --debug-source) — reproduce offline with the convert command, diagnose, fix, regression-test on the saved sources.
user-invocable: true
---

# Debugging a conversion offline via `convert` + `_source` dumps

Use this when a stored source file exists (`<pageDir>/_source/<page>.html`,
written by `debug.saveSourceHtmlFiles: true` / `--debug-source`). It is the
fast loop — no Graph call, no sign-in, no client id. For discrepancies where
no dump exists yet, see `handle-export-discrepancy` (fetch the page HTML
first). Keep real user files out of the repo: scratch work goes to
`knowledge/temp/` (gitignored).

1. **Reproduce offline** from the repo root (quote paths with spaces):

   ```bash
   npm start -- convert --source "<pageDir>/_source/<page>.html" --out knowledge/temp/repro
   diff "<reported .md>" "knowledge/temp/repro/<page>.md"
   ```

   (`convert` needs no `ONENOTE_CLIENT_ID`; images keep their Graph URLs.)

2. **Isolate the stage**: dump the intermediate Markdown *before* the
   code-language post-pass with a scratch script in `knowledge/temp/`
   (`htmlToMd(html, {})`), so you can tell whether the renderer
   (`html-to-md.ts`) or the code-lang pass (`code-lang.ts`) caused it.

3. **Diagnose at byte level** in the source HTML (grep for `&#160;`,
   `&#xFFFC;`, `data-tag`, `font-family`, positioned `<div>`s, `<img>` as a
   direct `<body>` child, parens inside Graph resource URLs, …) and confirm
   the root cause before coding.

4. **Failing test first** in the matching suite — `tests/code-lang.test.ts`,
   `tests/html-to-md.test.ts` or `tests/local-convert.test.ts` — then the
   minimal fix in `src/`. Match existing style; surgical diff. Calibrate
   model-based fixtures against the measured confidences noted at the top of
   `tests/code-lang.test.ts`.

5. **Regression-check**: re-run `convert` over ALL `_source/*.html` dumps of
   the notebook into `knowledge/temp/repro-all/` and diff against the previous
   outputs — confirm only intended lines changed. Then the full suite
   (`npm test`) and `npx tsc --noEmit`.

6. **Refresh the real note** (only when the fix is verified):
   `npm start -- convert --source "<page>.html"` with
   `"convert": { "outToSourceParent": true }` in the config, so the .md lands
   next to `_source/` where the original note lives.

7. **Document**: journal session in `knowledge/journal/YYYY-MM-DD.md`, test
   count in `knowledge/reference/commands.md` + `project_overview.md`; if the
   investigation surfaced a known limitation (information absent from the
   source format), record it per `knowledge/prompts/known_limitations.md`
   (README Known limitations / feature doc / extension README /
   `knowledge/reference/`).
