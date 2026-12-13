# skills/

Agent skills for onenote-convert-to-md — loaded in every session via `skill_paths`
in the project's `.vibe/config.toml` (see `../README.md`, "Wiring into the
agent").

## Format

One folder per skill, containing `SKILL.md`:

```
skills/<skill-name>/SKILL.md
```

```markdown
---
name: <skill-name>
description: <When should the agent load this skill? One or two sentences.>
user-invocable: true
---

# <Skill title>

Instructions the agent follows when the skill is loaded...
```

## Conventions

- `name` is kebab-case and unique; `description` says when to load the skill,
  not what it contains.
- Keep skills focused: one concern per skill. Reference material belongs in
  `../reference/`, plans in `../plans/`.
- Add a skill when the same instructions are needed repeatedly across
  sessions; a one-off instruction belongs in the conversation or in
  `../prompts/`. The base system prompt (`../system-prompt.md`) says to create
  a skill whenever it is beneficial — do not wait to be asked.

## Current skills

- `handle-export-discrepancy/` — a user-reported screenshot discrepancy
  (case_N): diagnose from page HTML, fix, regression-test on the saved pages,
  document in README/reference/journal
- `implement-plan-step/` — work on a ROADMAP plan step: implement + test +
  verify, then update plan doc, ROADMAP and journal in the same session
- `refactor-for-readability/` — clean-code readability refactor
  (behavior-preserving): baseline snapshot, file splits with barrel,
  stepdown ordering, intention-revealing names, why-only comments, verified
  by tests + output diffs after every step
- `offline-convert-debugging/` — user reports a wrong conversion and a
  `_source/<page>.html` dump exists: reproduce offline with the `convert`
  command, diagnose from the stored HTML, fix + regression-test on the saved
  sources, refresh the note in place
