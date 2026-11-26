---
name: First-setup interview
---

# First-setup interview

Run this when a fresh copy of the project template is opened for the first
time. Detection: `<PLACEHOLDER>` values still present in `AGENTS.md`,
`README.md`, `knowledge/system-prompt.md` or `knowledge/README.md`.

## Goal

Interview the user to collect the basic information about the new project,
then fill in every placeholder in the template so the project is ready to
work in. **Do not invent answers** — ask, and record what the user actually
says (or "default" / "skip" when they say so).

## How to run the interview

- Ask in small batches (2–4 questions at a time), one decision per question,
  using the structured question tool where available.
- Keep it conversational and short.
- If the user says "you decide" / "default" / "skip", pick a sensible
  default, record it as a default, and move on.

## What to collect

1. **Project name** — folder/repo name and display name.
2. **Purpose** — what the project does, the core idea(s), target users.
3. **Tech stack** — language(s), framework(s), database, key libraries,
   build/run commands.
4. **Repository** — GitHub repo URL, or "create a new one" (steps in
   `docs/setup_github_repository.md`); visibility (public/private), default
   branch, owner.
5. **Structure** — main folders/modules and what lives where.
6. **Conventions & rules** — coding standards, testing approach, commit
   message style, who handles git (default: the user handles all git
   operations), anything that must never be touched.
7. **Agent preferences** — how the user wants answers (concise/verbose),
   approval style, anything project-specific.
8. **Vibe wiring** — project-local `.vibe/` (default for a standalone
   project) or user-global `~/.vibe/`; the absolute path of the project on
   this machine goes into the wiring config only, never into repo docs.
9. **Known quirks / gotchas** — anything non-obvious about the project or
   its environment worth recording from day one.

## Where to write the answers

- `AGENTS.md` — name, purpose, structure, rules, repo link.
- `README.md` — name, purpose, tech stack, repo URL, layout, getting started.
- `knowledge/system-prompt.md` — identity, priorities, communication,
  project context.
- `knowledge/README.md` — wiring section (keep `<project>` placeholders in
  docs; absolute paths only in the `.vibe/` config outside the repo docs).
- `knowledge/plans/ROADMAP.md` — project name in the header; initial plan
  rows if the user already has plans.
- `knowledge/reference/project_overview.md` — durable overview record:
  purpose, stack, repo, structure, conventions, quirks.

## When done

- Verify no placeholders remain: search the repo for `<PROJECT` /
  `<PLACEHOLDER>` patterns and replace anything left.
- Confirm the session-start routine works: roadmap readable, `journal/`
  present, 2-hourly journal cron reminder scheduled (check the schedule list
  first — no duplicates).
- Write the first journal entry in `knowledge/journal/YYYY-MM-DD.md` (today)
  recording the setup interview and the decisions made.
- Tell the user the setup is complete and summarize what was filled in where.
