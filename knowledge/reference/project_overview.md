# Project overview — onenote-convert-to-md

Durable record from the first-setup interview (2026-11-26), refreshed
2026-12-02.

## Purpose

CLI tool that converts OneNote notebooks into Markdown files — for people
migrating their notes out of OneNote. Fetches notebooks/sections/pages/
attachments via the Microsoft Graph API and renders a Markdown file tree.
A VS Code extension wrapping the same core ships in `vscode-extension/`
(validated live 2026-12-02).

## Tech stack

- TypeScript (strict), Node.js 22.18+ (runs `.ts` directly, no build step),
  one runtime dependency (`@vscode/vscode-languagedetection`, self-contained:
  tfjs bundled, ~1.8 MB, no transitive deps — first dep, added 2026-12-04 for
  code-language detection), `node:test`, conventional commits
- Microsoft Graph API, OAuth device-code flow, `Notes.Read` permission

## Repository

- GitHub: <https://github.com/JadeWolfII/onenote-convert-to-md> (created;
  the user handles all git operations)

## Structure

- `src/` — converter core: `graph/` (client + device-code auth), `model.ts`,
  `html-to-md.ts` (renderer), `export.ts` (notebook → md tree, plan+write
  passes; `exportNotebook` + batch `exportNotebooks`; onConflict/dryRun/
  history), `frontmatter.ts` (YAML emit/parse), `config.ts` (settings file),
  `args.ts` (CLI parsing, `--flag=value`, `~` expansion), `sanitize.ts`,
  `filetype.ts`, `code-lang.ts` (ML code-block language detection, async
  post-pass), `local-convert.ts` (offline single-note convert from a stored
  `_source/*.html`, no Graph), `cli.ts` (entry: list / export / convert)
- `vscode-extension/` — VS Code extension wrapping the core (sidebar tree
  with notebook+section checkboxes, sign-in, export/dry-run/filter commands
  + title-bar buttons + per-item context actions; `npm run package` builds
  the `.vsix`) — see `docs/vscode_extension.md`
- `tests/` — `node:test` suite (**159 tests**)
- `docs/` — human-facing docs: `usage.md` (usage guide), `settings.md`
  (settings file reference), `vscode_extension.md` (extension incl.
  marketplace deploy manual), `setup_entra_app.md`,
  `setup_github_repository.md`
- `knowledge/` — AI workspace knowledge (skills, prompts, plans, reference,
  architecture, journal, temp)
- `onenote-convert-md.example.json` — settings-file template (copy to
  `.onenote-convert-md.json`)

## Conventions

- TypeScript strict; minimal dependencies (prefer stdlib / global fetch)
- Tests with `node:test`; conventional commit messages
- Vibe wiring: project-local `.vibe/` (config holds the absolute project
  path; never written into repo docs)
- Agent communication: concise and direct
- Approval rules: read-only work free; data-affecting actions proposed
  first, executed only on explicit go-ahead (`prompts/working_agreements.md`)
- Root `npm install` is approval-gated — typecheck via the extension's
  typescript (`knowledge/reference/commands.md`)

## Known quirks

- Not tracked here anymore — see `reference/graph-html-limitations.md`
  (what Graph HTML drops) and `reference/obsidian-quirks.md` (vault-side
  rendering quirks); the human-facing index is the README discrepancy table.
