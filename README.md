# onenote-convert-to-md

CLI tool that converts OneNote notebooks into Markdown files — for people
migrating their notes out of OneNote. Notebooks, sections, pages and
attachments are fetched via the Microsoft Graph API and rendered as a
Markdown file tree.

## Tech stack

- TypeScript (strict mode), Node.js 20+
- Microsoft Graph API (OAuth) for OneNote data — `Notes.Read` permission
- `node:test` for tests; conventional commits

## Repository

- GitHub: not created yet — create and wire up per `docs/setup_github_repository.md`

## Layout

- `src/` — converter core (Graph client, OneNote model, Markdown renderer)
  and CLI entry
- `tests/` — tests
- `docs/` — human-facing documentation
- `knowledge/` — AI workspace knowledge (skills, prompts, plans, reference,
  architecture, journal); see `knowledge/README.md`

## Getting started

Prerequisites: Node.js 20+, a Microsoft Entra app registration with the
`Notes.Read` permission (setup guide in `docs/`).

Build & run (once the MVP lands in `src/`):

- `npm install`
- `npm run build`
- `npm start -- --notebook <name> --out ./export`
