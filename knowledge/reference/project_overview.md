# Project overview — onenote-convert-to-md

Durable record from the first-setup interview (2026-11-26).

## Purpose

CLI tool that converts OneNote notebooks into Markdown files — for people
migrating their notes out of OneNote. Fetches notebooks/sections/pages/
attachments via the Microsoft Graph API and renders a Markdown file tree.
A VS Code extension wrapping the same core may follow later.

## Tech stack

- TypeScript (strict), Node.js 20+, `node:test`, conventional commits
- Microsoft Graph API, OAuth device-code flow, `Notes.Read` permission

## Repository

- Local folder: `onenote-convert-to-md`. GitHub repo: **not created yet** —
  create and wire up per `docs/setup_github_repository.md`. The user handles
  all git operations.

## Structure

- `src/` — Graph client, OneNote model, Markdown renderer, CLI entry
- `tests/` — tests
- `docs/` — human-facing docs
- `knowledge/` — AI workspace knowledge (skills, prompts, plans, reference,
  architecture, journal, temp)

## Conventions

- TypeScript strict; minimal dependencies (prefer stdlib / global fetch)
- Tests with `node:test`; conventional commit messages
- Vibe wiring: project-local `.vibe/` (config holds the absolute project
  path; never written into repo docs)
- Agent communication: concise and direct
- Approval rules: read-only work free; data-affecting actions proposed
  first, executed only on explicit go-ahead (`prompts/working_agreements.md`)

## Known quirks

- None recorded yet — add here as they surface.
