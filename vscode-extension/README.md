# OneNote to Markdown — VS Code extension

Export OneNote notebooks to a Markdown file tree directly from VS Code. There are two ways to import notebooks:

 - Import from local mht files/directories
 - Import from OneDrive

The extension contains: sidebar views, commands, and settings. It handles sign-in, connection, conflict policy and export to a local directory.

The Markdown layout is identical to the companion CLI (`onenote-convert-to-md`).

**Note**: *The converter is still work in progress. Unfortunately onenote format is not really standardized, so this is a best-effort converter. Please keep in mind that your mileage may vary and that you may need to do some manual cleanup.*

## What you get

- **Sidebar view "OneNote → Notebooks"**: notebooks, section groups,
  sections (checkboxes, persisted) and pages. Title-bar buttons:
  - **Export** (⇪)
  - **Dry run** (👁): runs the export without writing files.
  - **Filter pages** (🔍): filter pages by name.
  - **Sign in** (🔑): sign in to OneDrive.
  - **Refresh** (⟳): refresh the notebooks list.
  - Right-click a notebook/section for **Export this…** / **Dry run this…**.
- **Sidebar view "OneNote → Local files"** ($(files) icon): the offline side,
  visually separated from the Graph-connection actions above. Two title-bar
  buttons, both opening a picker and converting saved OneNote web archives
  (`.mht`/`.mhtml`), `.one` section files (e.g. from the automatic-backup
  folder) and `.onepkg` packages to Markdown **without any sign-in**:
  - **Import local file(s)…** (⇩)
  - **Import local folder…** (🗀, searched recursively)
  - Each file becomes `<out>/<fileBase>/<page>.md` plus `_images/` (and
    `_attachments/`); the empty view shows a welcome message with the same
    commands. Attachments not embedded in the .mht are still listed under
    `## Attachments` with a "not imported: missing in the .mht export" note.
  - A `.one` section file becomes `<out>/<sectionBase>/<page>.md` plus
    `_images/`/`_attachments/`, so importing a whole backup folder yields one
    folder per section automatically.
  - A `.onepkg` package ("Save As → Package") is unpacked in memory and becomes
    `<out>/<packageBase>/<sectionBase>/<page>.md` — the full notebook tree in
    one step.
  - **Known limitation:** a whole-notebook `.mht` stores no section/subpage
    hierarchy (only page titles in navigation order), so all its pages land
    in the single `<fileBase>/` folder — unlike the Graph export's
    `<notebook>/<section>/<page>.md` tree. To get one folder per section,
    export each section from OneNote as its own `.mht` (or import the backup
    folder's `.one` files) and use **Import local folder…**.
- **Export**: 
  - pages for exported in following structure:
    - `<out>/<notebook>/<section>/<page>.md` (section groups nest as folders; a page with subpages becomes a folder with a same-named `.md` inside)
  - images in `_images/` 
  - file attachments in `_attachments/` (hoisted under `## Attachments`), 
  - YAML frontmatter per page (`title`, `created`, `modified`, `tags`) 
  - internal OneNote page links rewritten (relative `.md` links or `[[wikilinks]]`)
  - highlights as `==text==` or colored `<mark>`, callout boxes as `> [!NOTE]`
- **Dry run**: writes nothing 
  - opens a read-only document listing every page/image/attachment with its target path plus the diff vs. the previous export.
- **Safe re-runs**: each export writes `.onenote-export.json` (sha1 per
  output file) into the notebook folder
  -  the next run reports `N added, N changed, N unchanged, N removed` in the "OneNote Export" output channel. Existing files are kept by default (`skip`); `overwrite` rewrites (hand-added YAML properties survive), `rename` writes `<name>-2.md` next to them, `update` overwrites only when the source is newer than the existing file (cp -u semantics — Graph page `lastModifiedDateTime` vs. the `.md`'s mtime for exports; the source file's mtime for local `.mht`/`.one`/`.onepkg` imports; assets without a source timestamp are kept).
- **Reliability**: Graph calls retry on 429/5xx with backoff
  - a failed page is skipped with a warning and counted, not aborting the export. Long runs show progress and are cancellable.

## Prerequisites (if importing directly from OneDrive): Microsoft Entra app registration (≈5 min, free)

1. Go to <https://entra.microsoft.com> → **Microsoft Entra ID** → **App
   registrations** → **New registration**; name it e.g. `onenote-convert-to-md`.
2. Supported account types: *Personal Microsoft accounts only* (or any
   directory + personal). Redirect URI (recommended): platform *Mobile and
   desktop applications*, URI `http://localhost`.
3. Open the registration → **Authentication** → Advanced settings →
   **Allow public client flows** = **Yes** → Save.
4. **API permissions** → Add → **Microsoft Graph** → **Delegated
   permissions** → add **`Notes.Read`**.
5. Copy the **Application (client) ID** from the Overview page — you will
   paste it into the `onenoteConvert.clientId` setting.

## Install

- From a `.vsix`: Extensions view → **…** → **Install from VSIX…**, or
  `codium --install-extension onenote-convert-to-md-<version>.vsix`, then
  reload the window.
- From source (development): clone the repository, open the
  `vscode-extension/` folder as the workspace, `npm install`, press **F5**
  (a pre-launch task builds the bundle; under Flatpak VSCodium the task
  falls back to the host Node via `/run/host` — if that fails, build from a
  host terminal with `npm run watch`).

## First run (if importing directly from OneDrive)

1. Set **`onenoteConvert.clientId`** in Settings (or launch with
   `ONENOTE_CLIENT_ID=<id>` in the environment).
2. Click the **OneNote** icon in the activity bar → the **Notebooks** view.
   If empty, press the **Refresh** (⟳) title-bar button.
3. **Sign in** (🔑 button or command "OneNote: Sign in"). With a valid
   cached token (`~/.onenote-convert-to-md/token.json`, shared with the
   CLI) it signs in instantly; otherwise a notification shows the device
   code (also on the clipboard) with an "Open sign-in page" button — under
   Flatpak that button can fail silently, so open
   <https://microsoft.com/devicelogin> manually and enter the code. The
   status bar switches to "✓ OneNote".

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `onenoteConvert.clientId` | `""` | Entra app registration client id (falls back to `ONENOTE_CLIENT_ID`) |
| `onenoteConvert.linkStyle` | `relative` | internal page links → relative `.md` links or `[[wikilinks]]` |
| `onenoteConvert.highlightStyle` | `mark` | highlights as `==text==` or `<mark>` keeping the color |
| `onenoteConvert.frontmatter` | `true` | YAML frontmatter per page |
| `onenoteConvert.onConflict` | `""` | existing-file policy `skip`/`overwrite`/`rename`/`update` (update = overwrite only when the source is newer, cp -u); empty = ask per run |
| `onenoteConvert.defaultOutDir` | `""` | prefills the output-folder picker (`~` expanded) |
| `onenoteConvert.codeLanguageDetection` | `marked` | language tag on code fences: `marked` (OneNote-marked only) / `thorough` (also plain-text pastes) / `aggressive` (experimental) / `off` |
| `onenoteConvert.codeLanguageConfidence` | `0.2` | minimum ML detection confidence (0–1) for a language tag |
| `onenoteConvert.codeLanguageExclude` | `["markdown"]` | languages never tagged on fences; `[]` tags everything |
| `onenoteConvert.sqlDialects` | `false` | refine `sql` fences to `plsql`/`tsql`/… (Obsidian only highlights plain `sql`) |
| `onenoteConvert.downloadResources` | `true` | download image/attachment resources into `_images/`/`_attachments/` next to each page and rewrite the links; off keeps the original Graph URLs |

The companion CLI (`npm start -- …` in the repository root) supports the
same options via flags and a `.onenote-convert-md.json` settings file —
see the repository's `docs/usage.md` and `docs/settings.md`.

## Troubleshooting

- Activation errors: **Help → Toggle Developer Tools** (console); Graph
  errors/retries: the "OneNote Export" output channel.
- `Missing client id` → set `onenoteConvert.clientId` or `ONENOTE_CLIENT_ID`.
- `AADSTS50011` redirect URI → add `http://localhost` (mobile/desktop) to
  the app registration. `AADSTS700016` → wrong client id/tenant.
- `403 Insufficient privileges` → grant consent for `Notes.Read` on first
  sign-in.
- Expired token → delete `~/.onenote-convert-to-md/token.json` and sign in
  again.
- Flatpak VSCodium: grant network (`flatpak override --user --share=network
  org.vscodium.codium`) if Graph calls fail; host filesystem access
  (`--filesystem=host`) is needed only for the in-app build task fallback.
- "Failed to register Continue config.yaml schema … `yaml.schemas` is not a
  registered configuration" — comes from the *Continue* extension, not this
  one; install the YAML extension (`redhat.vscode-yaml`) or ignore.

## Repository

<https://github.com/JadeWolfII/onenote-convert-to-md> — source, CLI,
full docs (`docs/`), tests.


## Buy me a coffee

If you find this tool useful and made your life a little easier and you want to thank me, you can do so here:

[Buy me a coffee! ☕](https://www.buymeacoffee.com/jadewolfii)


