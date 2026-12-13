import type { Element, MdOptions, Node, Text } from "./types.ts";
import { BLOCK } from "./types.ts";
import { SKIP } from "./parser.ts";
import { cssDecls, indentLevel } from "./style.ts";
import { render, renderChildren, renderContainerChildren } from "./render.ts";
/**
 * OneNote web-archive (.mht) exports express list items as paragraphs with a
 * negative text-indent (hanging indent) instead of <li> — the bullet is an
 * <img alt="To Do"> checkbox. Returns the item's nesting level (from
 * margin-left) when the block is such a hanging-indent paragraph, else null.
 */

export function renderList(el: Element, opts: MdOptions): string {
  const ordered = el.name === "ol";
  const startAttr = parseInt(el.attrs["start"] ?? "1", 10);
  const start = Number.isNaN(startAttr) ? 1 : startAttr;
  const lines: string[] = [];
  let idx = 0;
  const hanging = { last: -1 };
  for (const child of el.children) {
    if (child.type !== "element") continue;
    if (child.name === "li") {
      lines.push(renderListItem(child, ordered ? `${start + idx}. ` : "- ", opts));
      hanging.last = -1;
      idx++;
    } else if (!SKIP.has(child.name)) {
      // OneNote can nest non-<li> elements directly inside a list (e.g. a
      // pasted <img> as a child of <ul>) — render them in place so they are
      // not lost (case_9).
      let r = render(child, opts).replace(/^\n+|\n+$/g, "");
      if (child.name === "ul" || child.name === "ol") {
        if (hanging.last >= 0) {
          // sublist of the preceding hanging-indent item — nest under it
          const pad = "  ".repeat(hanging.last + 1);
          r = r.split("\n").map((l) => (l.trim() ? pad + l : l)).join("\n");
          hanging.last = -1;
        } else if (lines.length > 0) {
          // .mht exports nest a sublist as a DIRECT child of the parent <ul>
          // (Graph puts it inside the <li>) — indent one level so it renders
          // as a child of the preceding item
          r = r.split("\n").map((l) => (l.trim() ? "  " + l : l)).join("\n");
        }
      } else {
        r = trackHangingSibling(child, r, hanging);
      }
      if (r) lines.push(r);
    }
  }
  if (lines.length === 0) return "";
  return `\n\n${lines.join("\n")}\n\n`;
}

export function renderListItem(li: Element, marker: string, opts: MdOptions): string {
  // To-do list item: data-tag on the <li> or on a child <p>.
  const tag =
    li.attrs["data-tag"] ??
    (li.children.find(
      (c): c is Element => c.type === "element" && /^to-do/i.test(c.attrs["data-tag"] ?? ""),
    ) as Element | undefined)?.attrs["data-tag"] ??
    "";
  const toDo = /^to-do(:completed)?$/i.exec(tag);
  if (toDo) marker += /completed/i.test(toDo[1] ?? "") ? "[x] " : "[ ] ";
  // .mht exports put the To-Do checkbox as a leading <img alt="To Do"> in
  // the <li> instead of data-tag — same task marker, image dropped.
  let liKids = li.children;
  if (!toDo) {
    const imgToDo = leadingToDoImg(liKids);
    if (imgToDo) {
      marker += imgToDo.completed ? "[x] " : "[ ] ";
      liKids = [...liKids];
      liKids.shift();
      if (liKids[0]?.type === "text") {
        liKids[0] = { type: "text", text: (liKids[0] as Text).text.replace(/^[\s\u00a0]*(?:&nbsp;)?/, "") };
      }
    }
  }
  // Normalize item content: drop blank/whitespace-only lines (OneNote
  // emits whitespace-only text nodes around nested lists) but keep the
  // leading indent of nested list markers, then re-indent uniformly below.
  let content = renderChildren(liKids, opts)
    .replace(/^\n+/, "")
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => l.replace(/[ \t]+$/, ""))
    .join("\n");
  if (toDo) content = content.replace(/^- \[[ x]\] /, ""); // child <p> already emitted one
  // Cap the continuation indent at 4: a task marker `- [ ] ` is 6 wide, but
  // task-list content starts at column 2, so a 6-space indent under a to-do
  // item is an indented code block in Markdown — Obsidian would not nest
  // the child list. 2–4 spaces per level nests correctly everywhere.
  const pad = " ".repeat(Math.min(marker.length, 4));
  return `${marker}${content.split("\n").join(`\n${pad}`)}`;
}

/**
 * OneNote web-archive (.mht) exports express list items as paragraphs with a
 * negative text-indent (hanging indent) instead of <li> — the bullet is an
 * <img alt="To Do"> checkbox. Returns the item's nesting level (from
 * margin-left) when the block is such a hanging-indent paragraph, else null.
 */
export function hangingIndentLevel(el: Element): number | null {
  if (el.name !== "p" && el.name !== "div") return null;
  const ti = (cssDecls(el.attrs["style"] ?? "").get("text-indent") ?? "").trim();
  if (!/^-/.test(ti)) return null;
  return indentLevel(el);
}

/** True when the block's first content is a To-Do checkbox image. */

/** True when the block's first content is a To-Do checkbox image. */
export function leadingToDoImg(children: Node[]): { completed: boolean } | null {
  const first = children.find((c) => c.type === "element" || /\S/.test((c as Text).text.replace(/[\s\u00a0]/g, "")));
  if (first && first.type === "element" && first.name === "img" && /^to do/i.test(first.attrs["alt"] ?? "")) {
    return { completed: /completed/i.test(first.attrs["alt"] ?? "") };
  }
  return null;
}

/**
 * Renders a hanging-indent paragraph as a Markdown list item at its nesting
 * level (2 spaces per level, so items nest correctly); a leading To-Do
 * checkbox image becomes the `- [ ]` / `- [x]` task marker.
 */

/**
 * Renders a hanging-indent paragraph as a Markdown list item at its nesting
 * level (2 spaces per level, so items nest correctly); a leading To-Do
 * checkbox image becomes the `- [ ]` / `- [x]` task marker.
 */
export function renderHangingItem(el: Element, opts: MdOptions): string {
  const level = indentLevel(el);
  const kids = [...el.children];
  let marker = "- ";
  // drop leading whitespace-only text nodes
  while (kids.length && kids[0].type === "text" && !/\S/.test((kids[0] as Text).text.replace(/[\s\u00a0]/g, ""))) kids.shift();
  const toDo = leadingToDoImg(kids);
  if (toDo) {
    marker = toDo.completed ? "- [x] " : "- [ ] ";
    kids.shift(); // the checkbox img
    if (kids[0]?.type === "text") {
      kids[0] = { type: "text", text: (kids[0] as Text).text.replace(/^[\s\u00a0]*(?:&nbsp;)?/, "") };
    }
  }
  const inner = renderContainerChildren({ ...el, children: kids }, opts).trim();
  if (!inner) return "";
  const pad = "  ".repeat(level);
  const cont = `${pad}  `;
  return `\n\n${pad}${marker}${inner.split("\n").join(`\n${cont}`)}\n\n`;
}

/**
 * Tracks a preceding hanging-indent item while rendering sibling flow: a list
 * right after such an item is that item's sublist — nest it one level deeper.
 */

/**
 * Tracks a preceding hanging-indent item while rendering sibling flow: a list
 * right after such an item is that item's sublist — nest it one level deeper.
 */
export function trackHangingSibling(child: Node, r: string, state: { last: number }): string {
  if (child.type !== "element") return r;
  if ((child.name === "ul" || child.name === "ol") && state.last >= 0) {
    const pad = "  ".repeat(state.last + 1);
    state.last = -1;
    return r.split("\n").map((l) => (l.trim() ? pad + l : l)).join("\n");
  }
  if (child.name === "p" || child.name === "div") state.last = hangingIndentLevel(child) ?? -1;
  else if (BLOCK.has(child.name) || child.name === "table") state.last = -1;
  return r;
}
