# Obsidian rendering quirks

Facts about how exported Markdown renders in the user's Obsidian vault
(theme: **Minimal**), so export bugs are not chased in the wrong place.

## Tables: no outer rectangle with the Minimal theme

- Exported pipe tables are valid GFM (header row, `| --- |` delimiter,
  matching column counts) and Obsidian parses them as real tables — inner
  grid lines show.
- The missing **outer border** is the theme, not the file: Minimal's
  `theme.css` sets `--table-header-border-width: 0`,
  `--table-column-first-border-width: 0`, `--table-column-last-border-width: 0`,
  `--table-row-last-border-width: 0` on `body`, which removes the outer edges.
- Fix on the vault side (CSS snippet), not in the converter — Markdown tables
  carry no styling. Snippet to restore outer edges:

  ```css
  body {
    --table-header-border-width: var(--border-width);
    --table-column-first-border-width: var(--border-width);
    --table-column-last-border-width: var(--border-width);
    --table-row-last-border-width: var(--border-width);
  }
  ```

## Task lists

- A task item's content starts at column 2 (`- [ ] ` — the checkbox is
  content), so a nested list indents correctly with 2–4 spaces per level;
  6+ spaces is an indented code block and does not nest. The converter caps
  per-level indent at 4 (see `renderList` in `src/html-to-md.ts`).
