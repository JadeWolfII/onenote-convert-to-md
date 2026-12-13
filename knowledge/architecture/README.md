# architecture/

Architecture information and decisions for onenote-convert-to-md: module
overviews, data models, design decisions and their rationale.

## Conventions

- One file per topic or subsystem: `<topic>.md` (e.g.
  `application_structure.md`, `database_model.md`, `decisions.md`).
- Record decisions with context: what was decided, why, and what was
  rejected — so future sessions don't re-litigate settled questions.
- Human-facing manuals belong in the project repo's `docs/`, not here.
- **After every major architecture change, update these files in the same
  session** (new module/subsystem, changed data flow, new input format, new
  policy): add the module to `application_structure.md` and record the
  decision + rationale in `decisions.md`. Stale architecture docs are worse
  than none.
