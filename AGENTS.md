# onenote-convert-to-md

CLI tool that converts OneNote notebooks into Markdown files — for people
migrating their notes out of OneNote. Notebooks, sections, pages and
attachments are fetched via the Microsoft Graph API and rendered as a
Markdown file tree. A VS Code extension wrapping the same converter core
may follow later.

## Structure

- `src/` — converter core: Graph API client, OneNote model, Markdown
  renderer, CLI entry
- `tests/` — tests (`node:test`)
- `docs/` — human-facing documentation (setup guides, manuals)
- `knowledge/` — AI-facing workspace knowledge: skills, prompts, plans,
  reference, architecture, journal (layout in `knowledge/README.md`)

## Session-start routine

At the start of every session:

1. Read the base system prompt `knowledge/system-prompt.md`.
2. Read the plans roadmap `knowledge/plans/ROADMAP.md` (statuses + next step).
3. Read the last 2 files in `knowledge/journal/` to get up to speed with the
   last work.
4. Schedule the recurring journal reminder via cron — every 2 hours, prompt:
   update the journal for today's work (skip the edit if nothing meaningful
   happened). Check the schedule list first and do not duplicate an existing
   loop. Schedules are per-session, so this must be recreated in each new
   session.
5. Run the security scan (see `knowledge/reference/security-scanning.md`):
   `npm audit` in the repo root and in `vscode-extension/`, and check the
   state of `.github/` (dependabot.yml, workflows). Report any findings;
   fixes need explicit approval per "Don't" below.

## Development journal

Maintain the development journal in `knowledge/journal/` (one file per day,
`YYYY-MM-DD.md`; template in `knowledge/journal/README.md`; rules in
`knowledge/prompts/development_journal.md`). This applies in every session:

- Update the journal after any meaningful work and at the end of the session
  (projects touched, what was done, decisions, blockers, next steps).

## Plans roadmap

`knowledge/plans/ROADMAP.md` is the single index of the plans library —
sequence, status (DRAFT / APPROVED / IN PROGRESS / BLOCKED / DONE / DEFERRED /
OBSOLETE) and the next step per plan. This applies in every session:

- Read the roadmap (including its state) at the start of every session.
- When work on a plan advances or its status changes, update its state line
  in the roadmap in the same session. Never leave the roadmap stale.
- New plans are written per the planning rule
  (`knowledge/prompts/planning_rule.md`) into `knowledge/plans/<plan-name>.md`;
  superseded plans move to `knowledge/plans/used or old planned/`, never deleted.

## Workspace knowledge library

AI-related material (skills, prompts, plans, reference, architecture, journal)
lives in the `knowledge/` subfolder of this repository:

- `knowledge/skills/` — Vibe skills for this project
- `knowledge/prompts/` — reusable agent rules/prompts (journal rule, planning
  rule, first-setup interview, ...)
- `knowledge/plans/` — plans and the `ROADMAP.md` index
- `knowledge/reference/` — reference knowledge (commands, configuration,
  status, known quirks)
- `knowledge/architecture/` — architecture information and decisions
- `knowledge/journal/` — development journal (one file per day)
- `knowledge/temp/` — scratch/throwaway files (gitignored)

Keep this `AGENTS.md` lean: identity, structure and rules stay here; reference
material (commands, configuration, status, quirks) belongs in
`knowledge/reference/`.

## Working rules

- When something looks wrong with data or a run, first ask the user whether
  they did something manually (reset values, re-ran a script, edited rows by
  hand) before starting an investigation — the anomaly may be intentional.
- Ask general questions when they might help; ask for help when unsure.
- Blast radius: anything data-affecting is proposed first, executed only
  after explicit approval — see "Don't" below and the full rules in
  `knowledge/prompts/working_agreements.md`. Read-only investigation needs
  no approval.
- Throwaway scripts, DB probe files and other scratch artifacts go in
  `knowledge/temp/` (gitignored), not in `/tmp`.
- After every major architecture change, update `knowledge/architecture/`
  (`application_structure.md`, `decisions.md`) in the same session.

## Don't — never without explicit user approval

Propose first (exact steps, target, blast radius, rollback), then wait for
an explicit go-ahead. Full rules: `knowledge/prompts/working_agreements.md`.
Read-only work — reading files, `git status` / `git diff` / `git log`,
grep, checking configs, listing processes — needs no approval.

- Any database change on any environment (production, test, staging):
  migrations, DDL, **DML (INSERT / UPDATE / DELETE)**, data fixes, dedup
  deletes, type conversions — no DML query runs without approval, not even
  "harmless" one-row fixes.
- **Git pushes** and any history-changing git command (commit, rebase,
  amend, reset, ...) — the user handles all git operations, including pushes.
- Deploys, publishes, production API calls.
- Package installs, docker/containers, simulations that transform real data.
- Destructive shell commands (`rm -rf`, `git clean -fd`, force-push, ...).

## Version control

Never run git commits, git pushes, or any other history-changing git command
in this repository. The user handles all git operations themselves, including
pushes; leave changes in the working tree. See
`docs/setup_github_repository.md` for how the GitHub repository is created
and wired up.
