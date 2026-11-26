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
  `../prompts/`.
