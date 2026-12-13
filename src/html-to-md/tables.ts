import type { Element, MdOptions } from "./types.ts";
import { renderChildren } from "./render.ts";
/**
 * True for OneNote layout tables: borderless AND containing at least one 1pt
 * spacer gutter cell (`font-size:1pt`, `width:1px`). Data tables — even
 * borderless web tables — do not have 1pt spacer cells, so they keep rendering
 * as pipe tables.
 */

export function renderTable(el: Element, opts: MdOptions): string {
  const rows: Element[] = [];
  const collect = (node: Element) => {
    for (const child of node.children) {
      if (child.type !== "element") continue;
      if (child.name === "tr") rows.push(child);
      else if (child.name !== "td" && child.name !== "th") collect(child);
    }
  };
  collect(el);
  if (rows.length === 0) return "";
  const renderRow = (tr: Element) =>
    tr.children
      .filter((c): c is Element => c.type === "element" && (c.name === "td" || c.name === "th"))
      // A pipe-table cell cannot contain a literal newline — keep multi-line
      // cell content (e.g. one list entry per line in OneNote) as <br>, which
      // Obsidian renders as a line break inside the cell (case_8).
      .map((c) =>
        renderChildren(c.children, opts)
          .split("\n")
          .map((l) => l.replace(/\s+/g, " ").trim())
          .filter((l) => l !== "")
          .join("<br>")
          .replace(/\|/g, "\\|"),
      );
  const header = renderRow(rows[0]);
  const body = rows.slice(1).map(renderRow);
  const width = Math.max(header.length, ...body.map((r) => r.length));
  const line = (cells: string[]) => `| ${cells.concat(Array(width - cells.length).fill("")).join(" | ")} |`;
  const out = [
    line(header),
    `| ${Array(width).fill("---").join(" | ")} |`,
    ...body.map(line),
  ];
  return `\n\n${out.join("\n")}\n\n`;
}

/**
 * Renders a layout table as normal flow: each non-spacer cell's content becomes
 * its own block(s); spacer gutter cells (1pt, only &nbsp;) are dropped.
 * Nested real tables inside a content cell still render as pipe tables.
 */
export function renderLayoutTable(el: Element, opts: MdOptions): string {
  const cells: Element[] = [];
  const collect = (node: Element): void => {
    for (const c of node.children) {
      if (c.type !== "element") continue;
      if (c.name === "td" || c.name === "th") cells.push(c);
      else if (c.name !== "table") collect(c); // nested tables render on their own
    }
  };
  collect(el);
  const parts: string[] = [];
  for (const cell of cells) {
    const inner = renderChildren(cell.children, opts).trim();
    // spacer gutter cell: 1pt font and no visible text — drop it
    if (!inner.replace(/&nbsp;|\s/g, "")) continue;
    parts.push(inner);
  }
  return parts.length ? `\n\n${parts.join("\n\n")}\n\n` : "";
}

/**
 * True for OneNote layout tables: borderless AND containing at least one 1pt
 * spacer gutter cell (`font-size:1pt`, `width:1px`). Data tables — even
 * borderless web tables — do not have 1pt spacer cells, so they keep rendering
 * as pipe tables.
 */
export function isLayoutTable(el: Element): boolean {
  const border = (el.attrs["border"] ?? "").trim();
  const style = el.attrs["style"] ?? "";
  const borderless =
    border === "0" || /border(?:-width)?\s*:\s*(?:none|0(?:\.0+)?pt?)\b/i.test(style);
  if (!borderless) return false;
  let hasSpacer = false;
  const walk = (n: Element): void => {
    for (const c of n.children) {
      if (c.type !== "element") continue;
      if ((c.name === "td" || c.name === "th") && /font-size\s*:\s*1pt/i.test(c.attrs["style"] ?? "")) {
        hasSpacer = true;
      }
      walk(c);
    }
  };
  walk(el);
  return hasSpacer;
}

/**
 * Renders a layout table as normal flow: each non-spacer cell's content becomes
 * its own block(s); spacer gutter cells (1pt, only &nbsp;) are dropped.
 * Nested real tables inside a content cell still render as pipe tables.
 */
