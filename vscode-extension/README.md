# OneNote to Markdown — VS Code extension

Export OneNote notebooks to a Markdown file tree from VS Code: a sidebar
tree of notebooks → section groups → sections with checkboxes, device-code
sign-in (same Entra app registration and token cache as the CLI), and export
commands with progress, dry-run, conflict policy and export history.

- Full documentation: `../docs/vscode_extension.md` (setup, F5 dev host,
  settings, commands) and `../docs/usage.md` / `../docs/settings.md` (CLI +
  settings file)
- Setup of the Microsoft Entra app registration: `../docs/setup_entra_app.md`
- Repository: <https://github.com/JadeWolfII/onenote-convert-to-md>

## Use

1. Set `onenoteConvert.clientId` (or `ONENOTE_CLIENT_ID`).
2. OneNote icon in the activity bar → **Sign in** (title-bar key button or
   command palette).
3. Check notebooks/sections (or right-click one → **Export this…**).
4. Title-bar **Export** button → pick an output folder → Markdown tree.
   **Dry run** shows the manifest + diff in a read-only document without
   writing anything.
