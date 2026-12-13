# VS Code extension — OneNote to Markdown

A VS Code extension (`vscode-extension/`) wrapping the converter core in
`src/`: a sidebar tree of notebooks → section groups → sections (checkboxes)
→ pages, sign-in via the same Entra app registration and token cache as the
CLI, and "Export selected…" / "Dry run selected…" commands with progress and
an output log. The CLI keeps working unchanged; both share `src/` (bundled
into the extension with esbuild, zero runtime dependencies).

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
   opens. If empty: Ctrl+Shift+P → **"OneNote: Refresh notebooks"** (or the
   ⟳ button in the view's title bar). The view title bar also has the
   **Export** (⇪), **Dry run** (👁) and **Filter pages** (filter) buttons —
   the same commands are in the Command Palette (Ctrl+Shift+P → "OneNote: …").
   Right-click a **notebook or section** in the tree for inline actions:
   **Export this…** / **Dry run this…** (run on just that item). The view
   title bar also has a **Sign in** (key) button.
   The container has a second view, **"Local files"** ($(files) icon), kept
   visually separate from the Graph actions: its title bar has the
   **Import local file(s)…** (⇩) and **Import local folder…** (🗀) buttons,
   and the empty view shows a welcome message with the same command links.
   They convert saved `.mht`/`.mhtml` web archives, `.one` section files and
   `.onepkg` packages to Markdown **without sign-in** (pick file(s) — or a
   folder, searched recursively — then the output folder; each `.mht` becomes
   `<out>/<fileBase>/<page>.md` + `_images/`, each `.one` becomes
   `<out>/<sectionBase>/<page>.md`, a `.onepkg` becomes
   `<out>/<packageBase>/<sectionBase>/<page>.md`, like the CLI `local`
   command — see [local_files.md](local_files.md)).
   Files and folders get separate pickers on purpose: a single dialog with
   both `canSelectFiles` and `canSelectFolders` shows only folders on some
   platforms (GTK/Linux).
4. Ctrl+Shift+P → **"OneNote: Sign in"**. With a valid cached token
   (`~/.onenote-convert-to-md/token.json`, shared with the CLI) it signs in
   instantly; otherwise a notification shows the device code (also copied to
   the clipboard) with an "Open sign-in page" button — click it and enter the
   code. The status bar (bottom left) switches from "OneNote: sign in" to
   "✓ OneNote".
5. Expand a notebook, **check the sections** to export — or check the
   **notebook itself** to export all of it (selections persist across
   restarts). **"OneNote: Filter pages…"** narrows the page list by title.
6. Ctrl+Shift+P → **"OneNote: Export selected…"** → pick an output folder
   (prefilled from `onenoteConvert.defaultOutDir` when set). Progress shows
   as a notification — `OneNote export: <Notebook> (2/3) — <Page title>
   (12/40)` (notebook counter plus the page currently being written, with
   its index in the notebook); the full log — including the per-run **diff vs the
   previous export** (`N added, N changed, N unchanged, N removed`, from
   `.onenote-export.json` in each notebook folder) — is in the
   **"OneNote Export"** output channel. At the end: "Reveal in Explorer".
   If `onenoteConvert.onConflict` is empty, you are asked what to do with
   existing files (skip / overwrite / rename).
7. Ctrl+Shift+P → **"OneNote: Dry run selected…"** writes nothing — it opens
   a read-only document with the manifest (every page/image/attachment and
   its target path) plus the diff vs. the previous export.
8. Result: `<out>/<notebook>/<section>/…md`, same layout as the CLI export.

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `onenoteConvert.clientId` | `""` | Entra app registration client id (falls back to `ONENOTE_CLIENT_ID`) |
| `onenoteConvert.linkStyle` | `relative` | internal page links → relative `.md` links or `[[wikilinks]]` |
| `onenoteConvert.highlightStyle` | `mark` | highlights as `==text==` or `<mark>` with the color |
| `onenoteConvert.frontmatter` | `true` | YAML frontmatter per page |
| `onenoteConvert.onConflict` | `""` | existing-file policy: `skip` / `overwrite` / `rename`; empty = ask per run |
| `onenoteConvert.defaultOutDir` | `""` | prefill for the output-folder picker (`~` expanded) |
| `onenoteConvert.codeLanguageDetection` | `marked` | language tag on code fences: `marked` (OneNote-marked only) / `thorough` (also plain-text pastes) / `aggressive` (experimental) / `off` |
| `onenoteConvert.codeLanguageConfidence` | `0.2` | minimum ML detection confidence (0–1) for a language tag |
| `onenoteConvert.codeLanguageExclude` | `["markdown"]` | languages never tagged on fences; `[]` tags everything |
| `onenoteConvert.sqlDialects` | `false` | refine `sql` fences to `plsql`/`tsql`/… (Obsidian only highlights plain `sql`) |
| `onenoteConvert.downloadResources` | `true` | download image/attachment resources into `_images/`/`_attachments/` next to each page and rewrite the links; off keeps the original Graph URLs |

Troubleshooting: activation errors appear in **Help → Toggle Developer Tools**
(console); Graph errors/retries are logged in the "OneNote Export" output
channel.

- **"Failed to register Continue config.yaml schema … `yaml.schemas` is not a
  registered configuration"** — this comes from the *Continue* extension,
  not from OneNote to Markdown (this extension never writes to User
  Settings). It means the YAML extension (`redhat.vscode-yaml`) is not
  installed, so Continue cannot register its schema. Harmless for the
  OneNote export; fix by installing the YAML extension (Extensions view →
  "YAML", or `codium --install-extension redhat.vscode-yaml`) or by
  disabling Continue if you don't use it.

### Running under Flatpak (VSCodium)

- **The F5 pre-launch task (`npm: compile`) can fail inside the Flatpak
  sandbox** with `npm: příkaz nenalezen` (exit 127) — the sandbox doesn't see
  the host's `/usr/bin/npm` — or with `bad interpreter: /usr/bin/node-22`
  (exit 126) when calling `/run/host/usr/bin/npm` directly, because npm's
  shebang `#!/usr/bin/node-22` resolves to the *runtime's* /usr/bin, not the
  host's. The task therefore falls back to running the build script with the
  **host node explicitly**: `LD_LIBRARY_PATH=/run/host/lib64:… /run/host/usr/bin/node esbuild.js`
  (same as `npm run compile`, without npm; the `LD_LIBRARY_PATH` is needed
  because host node links against the host's `libnode.so.127` in `/lib64`,
  which the sandbox loader can't see — without it you get
  `error while loading shared libraries: libnode.so.127`). That needs host
  filesystem access: `flatpak override --user --filesystem=host org.vscodium.codium`.
  Without it, build from a **host terminal** instead (outside VSCodium):
  `cd vscode-extension && npm run watch` — F5 then uses the already-built
  `out/extension.js`.
- The token cache in the home directory is shared with the host CLI (the
  Flatpak sees the same `$HOME`).
- `vscode.env.openExternal` (the "Open sign-in page" button) can fail
  silently under Flatpak — fallback: the verification URL and code are in the
  notification text, on the clipboard, and in the "OneNote Export" channel;
  open the URL manually in your browser.
- The folder picker and file writes work inside the home directory (default
  Flatpak permission). If Graph calls fail with network errors, grant network
  access: `flatpak override --user --share=network org.vscodium.codium`.

## Layout

- `src/extension.ts` — activation, commands (sign in / refresh / export /
  dry run / filter pages / import local file), status bar, conflict QuickPick
- `src/api.ts` — Graph client factory (token cache + device code + retries)
- `src/notebookTree.ts` — tree data provider: notebook + section checkboxes,
  page-title filter
- Core (`../src/`): `exportNotebook` accepts `sections?`, `frontmatter?`,
  `linkStyle?`, `highlightStyle?`, `onConflict?`, `dryRun?` and the
  `GraphClient` accepts an `AbortSignal`; `exportNotebooks` is the batch
  entry point used by the CLI `--all`.

## Packaging a `.vsix` and publishing to the marketplace

### Build the .vsix locally

```bash
cd vscode-extension
npm install            # once — devDeps incl. @vscode/vsce
npm run package        # = vsce package → onenote-convert-to-md-<version>.vsix
```

The `.vsix` is a build artifact (gitignored: `vscode-extension/*.vsix`) and
contains only `package.json`, `README.md`, `media/icon.svg` and the bundled
`out/extension.js` (`.vscodeignore` keeps sources/tests out).

### Install the .vsix locally (test the package)

- Extensions view → **…** → **Install from VSIX…** → pick the `.vsix`, or
- `codium --install-extension vscode-extension/onenote-convert-to-md-0.1.0.vsix`

Then reload the window; the extension runs from the installed package.

### Publish to the Visual Studio Marketplace (manual)

1. **Publisher**: create one at <https://marketplace.visualstudio.com/manage>
   (needs an Azure DevOps organization) and set its name as `"publisher"` in
   `vscode-extension/package.json` (currently `"local"`).
2. **Personal access token**: Azure DevOps → User settings → Personal access
   tokens → New token, scope **Marketplace → Manage**.
3. **Login**: `cd vscode-extension && npx vsce login <publisher>` — paste the
   PAT when asked (stored in the vsce credentials store).
4. **Release**: bump `"version"` in `package.json`, `npm run package`, then
   `npx vsce publish` (or `npx vsce publish onenote-convert-to-md-<version>.vsix`
   to publish an existing file). New versions need a higher version number.
5. **Alternative — manual upload**: on the publisher's manage page
   (<https://marketplace.visualstudio.com/manage/publishers/<publisher>>)
   → upload the `.vsix` directly; Microsoft reviews before it goes live.
6. **Open VSX** — required for VSCodium users: VSCodium does not read the
   Microsoft Marketplace (its default gallery is <https://open-vsx.org>),
   so an extension visible in VS Code is **not** visible in VSCodium until
   published to Open VSX:
   1. Create an account at <https://open-vsx.org> → user settings →
      **Access Tokens** → create a token; export it: `export OVSX_PAT=<token>`.
   2. The Open VSX *namespace* must equal the `publisher` field in
      `vscode-extension/package.json`. If not yet claimed:
      `npx ovsx create-namespace <publisher>` (prove ownership if asked).
   3. `cd vscode-extension && npx ovsx publish` (publishes the packaged
      `.vsix`; or `npx ovsx publish onenote-convert-to-md-<version>.vsix`).
   4. Verify at `https://open-vsx.org/extension/<publisher>/onenote-convert-to-md`,
      then in VSCodium: Extensions view → search the extension name → Install.
      (If VSCodium still shows nothing, check which gallery it uses:
      `Help → Toggle Developer Tools` → the `extensionsGallery` entry in
      product.json; Flatpak builds point at open-vsx.org by default.)
   Note: Open VSX rejects packages without a license. The extension ships
   `vscode-extension/LICENSE` (MIT, mirrored at the repo root), which
   `vsce package` bundles into the `.vsix` as `extension/LICENSE.txt`.
   Alternative without publishing: users install the `.vsix` manually
   (Extensions view → … → Install from VSIX).

Note: publishing is a public, production action — run it only when ready
(and with an explicit go-ahead). The extension id is
`<publisher>.onenote-convert-to-md`.
