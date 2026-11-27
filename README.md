# onenote-convert-to-md

CLI tool that converts OneNote notebooks into Markdown files — for people
migrating their notes out of OneNote. Notebooks, sections, pages and
attachments are fetched via the Microsoft Graph API and rendered as a
Markdown file tree.

## Tech stack

- TypeScript (strict mode), Node.js 22.18+ (runs the `.ts` sources directly,
  no build step, zero runtime dependencies)
- Microsoft Graph API (OAuth device-code flow) for OneNote data — `Notes.Read` permission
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

Prerequisites: Node.js 22.18+, a Microsoft Entra app registration with the
`Notes.Read` permission (step-by-step guide in `docs/setup_entra_app.md`).

Run (no build step needed — Node runs the TypeScript directly):

- `npm start -- list` — list your OneNote notebooks
- `npm start -- export --notebook <name|id> --out ./export` — export one notebook
- `npm test` — run the test suite
- `npm install && npm run typecheck` — optional, type-checks with `tsc`

Set the app registration's client id via `--client-id` or the
`ONENOTE_CLIENT_ID` environment variable. The first run opens a device-code
sign-in; the token is cached in `~/.onenote-convert-to-md/token.json`.
