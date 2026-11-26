# Plan: MVP CLI export (mvp-cli-export)

Status: APPROVED — seeded during the first-setup interview (2026-11-26).

## Overview

Ship a minimal TypeScript CLI that authenticates against the Microsoft
Graph API, lists the user's OneNote notebooks, and exports one notebook
(sections → pages) as a tree of Markdown files with attachments downloaded
alongside. This is the foundation everything else (VS Code extension,
batch export, filtering) builds on.

## Step-by-step

1. Scaffold the project: `package.json`, `tsconfig.json` (strict), `src/`
   layout (graph client / model / renderer / CLI entry), `tests/`.
2. Graph auth: OAuth device-code flow against Microsoft Graph with a
   user-supplied Entra app registration (`Notes.Read`); token cached
   locally.
3. List notebooks: `GET /me/onenote/notebooks`.
4. Export one notebook: walk sections → pages, fetch page HTML
   (`.../pages/{id}/content`), convert HTML → Markdown, download image
   resources into an `attachments/` folder and rewrite links.
5. CLI surface: `onenote-convert-to-md --notebook <name|id> --out <dir>`.
6. Tests with `node:test`: HTML→MD conversion fixtures, tree building,
   filename sanitization.

## Challenges and how to address them

- **OneNote page HTML is not standard HTML** (lots of inline styles,
  `data-*` attributes) — convert pragmatically: headings, lists, bold/
  italic, links, images, tables where feasible; don't aim for pixel-perfect.
- **Auth friction** — device-code flow needs an app registration; document
  it in `docs/` and support env vars for client ID.
- **Rate limits / large notebooks** — sequential fetching with retry and
  basic backoff; keep the MVP single-notebook.
- **Filename collisions / illegal characters** — sanitize page titles for
  filesystem-safe names, dedupe with suffixes.

## Dependencies and how to manage them

- Microsoft Graph API access + Entra app registration (user sets this up;
  guide in `docs/`).
- Node.js 20+ runtime.
- Minimal npm deps: an HTML→Markdown converter (or a small hand-rolled one
  to keep deps at zero) and an HTTP client (global `fetch`).

## Assumptions and how to validate them

- Graph `Notes.Read` with device-code flow is sufficient for personal
  notebooks — validate early with a real account before building the UI
  around it.
- Page content endpoint returns convertible HTML for typical notes —
  validate against a real notebook with images and tables.
- Users are comfortable with a CLI + app registration — validate by
  walking through the flow once manually.
