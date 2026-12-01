# Project overview — onenote-convert-to-md

Durable record from the first-setup interview (2026-11-26).

## Purpose

CLI tool that converts OneNote notebooks into Markdown files — for people
migrating their notes out of OneNote. Fetches notebooks/sections/pages/
attachments via the Microsoft Graph API and renders a Markdown file tree.
A VS Code extension wrapping the same core may follow later.

## Tech stack

- TypeScript (strict), Node.js 22.18+ (runs `.ts` directly, no build step),
  zero runtime dependencies, `node:test`, conventional commits
- Microsoft Graph API, OAuth device-code flow, `Notes.Read` permission

## Repository

- Local folder: `onenote-convert-to-md`. GitHub repo: **not created yet** —
  create and wire up per `docs/setup_github_repository.md`. The user handles
  all git operations.

## Structure

- `src/` — converter core: `graph/` (client + device-code auth), `model.ts`,
  `html-to-md.ts` (renderer), `export.ts` (notebook → md tree, plan+write
  passes), `frontmatter.ts` (YAML emit/parse), `config.ts` (settings file),
  `sanitize.ts`, `filetype.ts`, `cli.ts` (entry)
- `vscode-extension/` — VS Code extension wrapping the core (sidebar tree,
  sign-in, export; F5 dev host — see `docs/vscode_extension.md`)
- `tests/` — `node:test` suite (83 tests)
- `docs/` — human-facing docs: `settings.md` (settings file reference),
  `setup_entra_app.md`, `vscode_extension.md`, …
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
