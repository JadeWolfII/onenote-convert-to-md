---
name: Known limitations
---

Whenever a **known limitation** is discovered — a user report, a format
investigation, or debugging that proves the source data simply does not carry
the information (e.g. a whole-notebook `.mht` stores no section hierarchy) —
record it in the appropriate places in the same session. Do not leave it only
in the chat or the journal.

## Where to document what

- **Project-wide / product limits** → the `## Known limitations` section of
  the project `README.md` (short bullet + workaround if one exists).
- **Feature-specific limits** (e.g. the `local` .mht importer) → the
  feature's human-facing doc (`docs/local_files.md`, …), typically in a Tips
  or limitations note; if the feature is user-facing in the VS Code
  extension, also add a short note to `vscode-extension/README.md`.
- **Technical detail** — what exactly the source format/API drops and why it
  cannot be recovered → a topic file in `knowledge/reference/`
  (`graph-html-limitations.md`, `local-onenote-formats.md`, …).
- **Session record** → `knowledge/journal/YYYY-MM-DD.md` per
  `development_journal.md`.

## Wording rules

- State the limitation factually, name the source that lacks the information,
  and give the workaround when there is one (e.g. "export each section as its
  own `.mht`").
- Never delete history: superseded limitations move or get reworded, not
  erased; link between the README bullet and the reference detail instead of
  duplicating.
- Keep user data out of these docs — no absolute paths, machine/user names,
  or real note contents; use placeholders.
