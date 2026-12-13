# prompts/

Reusable agent rules/prompts for onenote-convert-to-md. Each file starts with
frontmatter (`--- name: ... ---`) so it can also be loaded as a skill-like
prompt.

Current prompts:

- `development_journal.md` — the development-journal rule (when and how to
  write `../journal/` entries)
- `planning_rule.md` — how plans are structured and where they are saved
- `working_agreements.md` — user-set working agreements: what is read-only
  (no approval) vs. what must be proposed first (DB DDL/DML, git pushes,
  deploys, installs, destructive commands, ...)
- `known_limitations.md` — when a known limitation is discovered, record it
  in the appropriate places (README, feature docs, extension README,
  `../reference/`, journal)
- `first_setup_interview.md` — the interview the agent runs with the user
  when a project is created from this template (fills in all placeholders)

## Conventions

- Add a prompt here when the same rule should apply in every session.
- Keep prompts generic; project-specific facts (commands, quirks, status)
  belong in `../reference/`, decisions in `../architecture/`.
