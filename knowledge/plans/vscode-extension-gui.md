# Plan: VS Code extension GUI (vscode-extension-gui)

Status: IN PROGRESS — planned with the user on 2026-11-27, approved
2026-11-30 ("we can proceed with the plan"). Step 1 (scaffold) done
2026-11-30: `vscode-extension/` created, devDeps installed
(`typescript`, `@types/vscode`, `@types/node`, `esbuild`), esbuild bundle
`out/extension.js` builds, `tsc --noEmit` clean (extension + core), docs in
`docs/vscode_extension.md`. Core gained `sections?: string[]` filter and
`AbortSignal` support (tested). Next: step 8 — user F5 smoke run.
User decisions:
**VS Code extension** as the GUI form (not a standalone desktop/web app),
**v1 scope = export flow with section picker**.

## Overview

Ship a VS Code extension (`vscode-extension/`) that wraps the existing
converter core in `src/` and gives it a GUI: a sidebar tree of OneNote
notebooks → sections (with checkboxes), sign-in status, and an
"Export selected" command that writes the Markdown tree to a chosen folder
with progress and a log. The CLI keeps working unchanged; both share the
same Graph client, auth token cache (`~/.onenote-convert-to-md/token.json`)
and Entra app registration.

Wireframe of the sidebar view:

```
ONENOTE
├─ ▾ Work Notes            [checkbox]
│   ├─ ☑ Projects
│   ├─ ☐ Ideas
│   └─ ☑ Archive 2025
├─ ▾ Personal              [ ]  (tri-state when children differ)
└─ ⟳ refresh   [sign-in status in status bar]

Command palette:
  OneNote: Sign in
  OneNote: Refresh notebooks
  OneNote: Export selected sections…   → folder picker → progress → reveal
```

## Step-by-step

1. **Scaffold `vscode-extension/`** — own `package.json` (`engines.vscode`,
   `activationEvents`, `contributes`: sidebar view container + "OneNote" view,
   commands, configuration setting `onenoteConvert.clientId`, menu items),
   `tsconfig.json`, activity-bar icon (`media/icon.svg`). Bundle with
   esbuild to `out/extension.js` so the core's `.ts` imports don't depend on
   the extension host's Node version.
2. **Auth wiring** — `Sign in` command reuses `getAccessToken()` from
   `src/graph/auth.ts`; the device-code message is shown in a notification
   with an "Open sign-in page" button (`vscode.env.openExternal`) and the
   code copied to clipboard; token cache shared with the CLI. Client id from
   the `onenoteConvert.clientId` setting, falling back to `ONENOTE_CLIENT_ID`.
   Status bar item shows signed-in/expired state.
3. **Notebook tree** — `TreeDataProvider`: notebooks → sections with
   tri-state checkboxes (`TreeItem.checkboxState`), pages listed read-only
   under sections. Refresh command. Selection persisted in
   `workspaceState`.
4. **Export command** — "Export selected sections…": folder picker
   (`showOpenDialog`, `canSelectFolders`), runs the core exporter with a
   section filter, `withProgress` per page, log to a "OneNote Export" output
   channel, then offers "Reveal in Explorer".
5. **Core extension (small, tested)** — `exportNotebook` gains
   `sections?: string[]` (ids or names to include; default all) and an
   optional `AbortSignal` threaded into `GraphClient` requests for
   cancellation. Unit tests in `tests/`.
6. **Tests** — core filter/abort tests with `node:test`; keep all extension
   code thin (UI wiring only) so the core tests cover the logic.
7. **Docs** — `docs/vscode_extension.md`: install (F5 dev host, later
   `.vsix`), settings, first sign-in, export walkthrough.
8. **Validate** — F5 smoke run in VS Code with a real app registration:
   sign in, tree loads, export one section, Markdown tree appears.

## Challenges and how to address them

- **Extension host Node vs core's `.ts` imports** — don't rely on type
  stripping inside the host; bundle extension + core with esbuild
  (`npm run watch` for dev, `npm run package` for vsix).
- **`npm install` is approval-gated** (working agreements) — propose the
  exact devDependency list (`typescript`, `@types/vscode`, `@types/node`,
  `esbuild`; optionally `vsce` for packaging) and wait for go-ahead before
  implementing.
- **Device-code UX inside VS Code** — open the verification URL via
  `vscode.env.openExternal`, show the code in a notification with a copy
  button; log everything to the output channel so the CLI flow stays
  debuggable.
- **Section picker state** — checkbox state lives on `TreeItem`s; persist
  the checked section ids in `workspaceState` and restore on refresh.
- **Long exports / cancellation** — `withProgress` + cancellation token →
  `AbortSignal` into core fetch calls (small core change); Graph retry logic
  already handles 429/5xx.
- **Testing the UI** — no display in this environment; keep the extension
  layer thin and unit-test the core. `@vscode/test-electron` e2e is
  optional/deferred (it downloads VS Code — network + approval).

## Dependencies and how to manage them

- Dev-only, installed once via `npm install` in `vscode-extension/`
  (proposed for explicit approval first): `typescript`, `@types/vscode`,
  `@types/node`, `esbuild`; later optionally `vsce` (packaging) and
  `@vscode/test-electron` (e2e). **No runtime dependencies** — the core is
  zero-dep and gets bundled in.
- VS Code `engines.vscode` pinned to a recent stable (checkbox/tree APIs);
  the user runs the Extension Development Host (F5).
- Reuses: `src/` core (graph client, auth, exporter), token cache, Entra app
  registration per `docs/setup_entra_app.md` (same client id as the CLI, or
  its own).
- Node.js 22.18+ for running core tests / the CLI, as in the MVP.

## Assumptions and how to validate them

- esbuild can bundle the core's `.ts`-extension imports — validate with the
  first F5 smoke run.
- Device-code sign-in works from inside the extension host via
  `openExternal` — validate manually once with a real client id.
- Users already have (or can create) the Entra app registration; the
  extension setting falls back to `ONENOTE_CLIENT_ID` — validate in the F5
  walkthrough.
- Section checkbox selection maps cleanly to an export filter — validate
  with unit tests on the new `sections` option in `tests/export.test.ts`.
- The sidebar tree with checkboxes is enough UI for v1 (no webview needed)
  — validate by walking the export flow once manually; add a webview only
  if the user wants page preview later.

## Out of scope for v1

Page Markdown preview, settings UI beyond client id, publishing to the
marketplace. Batch/multi-notebook export, page filtering, dry-run, conflict
policies, export history, frontmatter/link-style options, section groups and
subpage fidelity moved to `export-quality-batch-export.md` (plan #3).
