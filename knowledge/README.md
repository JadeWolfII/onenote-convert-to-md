# onenote-convert-to-md — knowledge

AI-facing knowledge for the onenote-convert-to-md project: skills, prompts, plans,
reference, architecture and the development journal. Human-facing
documentation stays in the project repo (`docs/`, `README.md`); this folder
holds only the material the agent works from.

## Layout

- `system-prompt.md` — base system prompt for the project: the main
  instructions the user sets for the agent
- `skills/` — agent skills (`SKILL.md` per skill, see `skills/README.md`)
- `prompts/` — reusable agent rules/prompts: `development_journal.md` (the
  journal rule), `planning_rule.md` (how plans are written),
  `working_agreements.md` (user-set approval rules: read-only vs.
  propose-first), `known_limitations.md` (record discovered limitations in
  README / feature docs / extension README / `reference/`), 
  `first_setup_interview.md` (interview the user when a
  project is created from the template)
- `journal/` — development journal: chronological record of work, one file
  per day (`YYYY-MM-DD.md`), maintained per `prompts/development_journal.md`
- `plans/` — plans (`<plan-name>.md`) plus `ROADMAP.md`, the single index of
  plan sequence and status; superseded plans go to `used or old planned/`
  instead of being deleted
- `reference/` — reference knowledge: commands, configuration, status, known
  quirks — extracted from the project `AGENTS.md`, plus project-wide guides.
  Notable: `commands.md` (test/typecheck/compile/CLI-smoke commands),
  `configuration.md` (settings file keys, CLI flags, precedence, token
  cache), `graph-html-limitations.md` (what the Graph API drops and the
  converter cannot recover — e.g. tab-indented to-do paragraphs lose their
  level, so they export flat), `obsidian-quirks.md` (vault-side rendering
  quirks, e.g. Minimal theme hides table outer borders)
- `architecture/` — architecture information and decisions
- `gui/` — UI design material (mockups, screenshots, exports)
- `temp/` — scratch/throwaway files (gitignored)

## Wiring into the agent

Default for a standalone project — project-local Vibe config in
`<project>/.vibe/`:

- `<project>/.vibe/config.toml` with
  `skill_paths = ["<absolute path of project>/knowledge/skills"]` so the
  skills load in every session in this project
- `<project>/.vibe/AGENTS.md` pointing at `<project>/knowledge/system-prompt.md`,
  so the base system prompt loads at every session start

Alternative when the knowledge is shared across several repos — user-global
`~/.vibe/config.toml` + `~/.vibe/AGENTS.md` with the same two entries.

Notes:

- The wiring config holds the absolute path of the project on the machine —
  it is filled in during the first-setup interview. Never write absolute
  paths or machine/user names into the repo's own docs; use `<project>`
  placeholders there.
- Relative path from the project root to this folder: `knowledge/`.

## Conventions

- Put new material where the agent will look: skills in `skills/`, plans in
  `plans/`, reusable rules in `prompts/`, reference knowledge in
  `reference/`, architecture info and decisions in `architecture/`, session
  records in `journal/`, UI design material in `gui/`, scratch files in
  `temp/`.
- Keep the project `AGENTS.md` lean: identity, structure and rules stay
  there; reference material (commands, configuration, status, quirks)
  belongs in `reference/` here.
- Human-facing manuals stay in the project repo (`docs/`, `README.md`).
- Journal entries follow the template in `journal/README.md`; one file per
  day, `YYYY-MM-DD.md`.
