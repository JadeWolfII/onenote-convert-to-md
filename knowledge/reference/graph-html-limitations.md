# Graph HTML limitations (OneNote → Markdown fidelity)

The reported screenshot cases (case_2 … case_6) are indexed in the project
`README.md` under "Known limitations & reported discrepancies"; this file is
the detailed reference behind the "known limitation" rows.

Facts established by inspecting real page HTML fetched via the Microsoft
Graph API (`/me/onenote/pages/{id}/content`, `Accept: text/html`). These are
limits of what the API serializes — the converter cannot recover them.

- **Paragraph Tab-indent is dropped.** A `<p>` indented in OneNote via Tab
  arrives with no `margin-left`/`text-indent` and no leading whitespace
  (e.g. the "case-company TEST" block in Notebook/General/Connections). Only literal
  typed spaces and `&#160;` survive — those are preserved (`&nbsp;`). A
  **block-level** `margin-left` (on a positioned div) does survive and is
  rendered as a `&nbsp;&nbsp;` indent per 36pt level since 2026-12-01.
- **Flat to-do paragraphs lose their level.** To-do items created as
  tab-indented paragraphs serialize as flat sibling
  `<p data-tag="to-do[:completed]">` with identical styles — no nesting info
  at all (e.g. the "Projects" block in Notebook/Tasks/New naming problems:
  MNI/DEV/PROD/Panka/DEV/PROD all siblings). They export as a flat task list.
  Real list nesting *is* serialized as nested `<ul><li>` and is rendered
  correctly (e.g. the "Plan" list on the same page, 4 levels on the Tasks
  pages) — zero `margin-left` occurrences on those pages, nesting comes
  solely from `<ul>` depth.
- **`level`/`order` are not serialized** in page list responses for consumer
  (MSA) accounts — subpage levels are probed server-side via
  `$filter=level eq N` instead (works; `$select=level` returns nothing).
- **Visual only**: OneNote's paragraph spacing / floating text boxes carry no
  spacing info beyond `position:absolute` + `top`/`left`, which the export
  renders as `---` separated blocks.

If a screenshot shows indentation that the export lacks, check the saved
page HTML (`knowledge/temp/*.html`) for `margin-left`/`text-indent`/leading
whitespace/nested `<ul>` — if none is present, it is one of the cases above.
