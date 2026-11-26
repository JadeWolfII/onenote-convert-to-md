---
name: Development journal
---

Maintain a development journal in `knowledge/journal/`. One file per day:
`journal/YYYY-MM-DD.md`.

## When to write

- **End of every session** — before finishing, create or update today's
  journal entry summarizing what was done.
- **After any meaningful work** — a code change, a decision, a blocker, a
  plan, or an investigation that produced findings worth remembering.
- **Periodically during long sessions** — if a session runs long, update the
  entry at natural phase boundaries (e.g. after completing a milestone).

## What to record

For each session, record:

1. **Projects touched** — which projects/repositories were worked on.
2. **What was done** — concise bullets: files changed, features added,
   bugs fixed, investigations run.
3. **Decisions** — key choices made and the reasoning behind them.
4. **Blockers / open questions** — anything unresolved that the next
   session should pick up.
5. **Next steps** — concrete actions for the next session.

## Format

Follow the template in `journal/README.md`. Keep entries factual and
concise. Do not repeat information already in code comments, commit
messages, or plan documents — the journal is a high-level chronological
record, not a duplicate of the codebase.

## File management

- Create `journal/YYYY-MM-DD.md` if it does not exist for today.
- Append new sessions to the existing file under a `### Session HH:MM`
  heading.
- If the user explicitly says "no journal" or "skip the journal", skip
  the update for that session only.
