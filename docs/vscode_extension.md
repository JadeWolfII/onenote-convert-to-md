# VS Code extension — OneNote to Markdown

A VS Code extension (`vscode-extension/`) wrapping the converter core in
`src/`: a sidebar tree of notebooks → section groups → sections (checkboxes)
→ pages, sign-in via the same Entra app registration and token cache as the
CLI, and an "Export selected sections…" command with progress and an output
log. The CLI keeps working unchanged; both share `src/` (bundled into the
extension with esbuild, zero runtime dependencies).

## Setup

1. Create the Entra app registration per `docs/setup_entra_app.md` (same one
   as the CLI can be reused).
2. **Open the `vscode-extension/` folder itself as the workspace** (File →
   Open Folder → `vscode-extension`) — the launch config lives there — and run
   `npm install` once in its integrated terminal (devDeps: `typescript`,
   `@types/vscode`, `@types/node`, `esbuild`). The `Run Extension` launch
   config (`.vscode/launch.json`) builds via the `npm: compile` pre-launch
   task automatically.
3. Press **F5** (or Run → Start Debugging → "Run Extension"). A new
   **Extension Development Host** window opens — that is where you test, not
   your main window.
4. In the **dev host** window, set **`onenoteConvert.clientId`** in Settings
   (Ctrl+, → search `onenoteConvert.clientId`). The property only exists where
   the extension is loaded (the dev host); in your main window it does not
   appear. Alternative: launch VSCodium with `ONENOTE_CLIENT_ID=<id>` in the
   environment.

## Use (F5 walkthrough)

1. In the Extension Development Host window that F5 opened, set
   **`onenoteConvert.clientId`** in Settings (or launch with
   `ONENOTE_CLIENT_ID=<id> code .`). Without it, sign-in fails with
   "Missing client id".
2. Make sure the bundle is built: in the dev host's integrated terminal run
   `npm run compile` in `vscode-extension/` (`npm run watch` for
   auto-rebuild on changes).
3. Click the **OneNote** icon in the activity bar → the **Notebooks** view
   opens. If empty: Ctrl+Shift+P → **"OneNote: Refresh notebooks"**.
4. Ctrl+Shift+P → **"OneNote: Sign in"**. With a valid cached token
   (`~/.onenote-convert-to-md/token.json`, shared with the CLI) it signs in
   instantly; otherwise a notification shows the device code (also copied to
   the clipboard) with an "Open sign-in page" button — click it and enter the
   code. The status bar (bottom left) switches from "OneNote: sign in" to
   "✓ OneNote".
5. Expand a notebook, **check the sections** to export (persists across
   restarts).
6. Ctrl+Shift+P → **"OneNote: Export selected sections…"** → pick an output
   folder. Progress shows as a notification; the full log is in the
   **"OneNote Export"** output channel. At the end: "Reveal in Explorer".
7. Result: `<out>/<notebook>/<section>/…md`, same layout as the CLI export.

Troubleshooting: activation errors appear in **Help → Toggle Developer Tools**
(console); Graph errors/retries are logged in the "OneNote Export" output
channel.

### Running under Flatpak (VSCodium)

- `npm`/esbuild run fine inside the Flatpak sandbox; the token cache in the
  home directory is shared with the host CLI.
- `vscode.env.openExternal` (the "Open sign-in page" button) can fail
  silently under Flatpak — fallback: the verification URL and code are in the
  notification text, on the clipboard, and in the "OneNote Export" channel;
  open the URL manually in your browser.
- The folder picker and file writes work inside the home directory (default
  Flatpak permission). If Graph calls fail with network errors, grant network
  access: `flatpak override --user --share=network org.vscodium.codium`.

## Layout

- `src/extension.ts` — activation, commands, status bar
- `src/api.ts` — Graph client factory (token cache + device code + retries)
- `src/notebookTree.ts` — tree data provider with checkbox state
- Core (`../src/`): `exportNotebook` accepts `sections?: string[]` (ids or
  names, case-insensitive) and the `GraphClient` accepts an `AbortSignal`.

Packaging to a `.vsix` (optional, later): install `vsce` and run
`vsce package`.
