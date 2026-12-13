import type { Element, Node, MdOptions, Text } from "./types.ts";
import { BLOCK, HEADINGS } from "./types.ts";
import { SKIP } from "./parser.ts";
import { normalizeText, rawText, rawCodeText, escapeMd, mdLink } from "./text.ts";
import { styleOf, wrap, blockBackground, indentLevel, indentLines, calloutMd } from "./style.ts";
import { webPasteUrl, webPasteMd, isOcrAlt, htmlCommentText } from "./serialize.ts";
import { renderList, hangingIndentLevel, renderHangingItem, trackHangingSibling } from "./lists.ts";
import { isLayoutTable, renderLayoutTable, renderTable } from "./tables.ts";

/** Matches a block consisting solely of hoisted-attachment cross-links. */
export const ATTACHMENT_LINK_ONLY = /^(?:\[[^\]]*\]\(#attachments\)\s*)+$/;

export function render(el: Element, opts: MdOptions): string;
export function render(node: Node, opts: MdOptions): string;
export function render(node: Node, opts: MdOptions): string {
  if (node.type === "text") return normalizeText(node.text);
  const el = node;
  if (SKIP.has(el.name)) return "";
  // OneNote to-do items carry data-tag="to-do" / "to-do:completed" — render
  // as a Markdown task list item; consecutive items are joined by cleanup.
  const toDo = /^to-do(:completed)?$/i.exec(el.attrs["data-tag"] ?? "");
  if (toDo) return renderToDoItem(el, toDo, opts);
  switch (el.name) {
    case "br":
      return "\n";
    case "hr":
      return "\n\n---\n\n";
    case "img":
      return renderImg(el, opts);
    case "a":
      return renderAnchor(el, opts);
    case "object":
      return renderAttachmentObject(el, opts);
    case "pre": {
      const code = rawText(el).replace(/\n$/, "");
      return `\n\n\`\`\`\n${code}\n\`\`\`\n\n`;
    }
    case "code":
      return `\`${rawText(el).trim()}\``;
    case "blockquote":
      return renderBlockquote(el, opts);
    case "ul":
    case "ol":
      return renderList(el, opts);
    case "table":
      // OneNote wraps page content in invisible layout tables (border=0,
      // 1pt spacer gutter cells, one big rowspan cell with the content) —
      // seen in .mht web-archive exports. Unwrap those to normal flow;
      // real data tables (border=1 / border-color set) render as pipe tables.
      if (isLayoutTable(el)) return renderLayoutTable(el, opts);
      return renderTable(el, opts);
  }
  if (HEADINGS.has(el.name)) return renderHeading(el, opts);
  // OneNote places each note block in an absolutely positioned element —
  // render every such block as its own paragraph, separated from the
  // previous block by a horizontal line, even for inline tags.
  const positioned = /position\s*:\s*(absolute|fixed)/i.test(el.attrs["style"] ?? "");
  if (positioned) return renderPositionedBlock(el, opts);
  if (BLOCK.has(el.name)) return renderBlock(el, opts);
  // Inline element (span, font, small, ...) — honor inline styles.
  const inner = renderChildren(el.children, opts);
  return wrap(inner, styleOf(el), opts.highlightStyle ?? "mark");
}

/** OneNote to-do element (data-tag="to-do[:completed]") → `- [ ]`/`- [x]` task item. */
function renderToDoItem(el: Element, toDo: RegExpExecArray, opts: MdOptions): string {
  const inner = renderChildren(el.children, opts).trim().replace(/\n{2,}/g, "\n");
  if (!inner) return "";
  const marker = /completed/i.test(toDo[1] ?? "") ? "- [x] " : "- [ ] ";
  // same 4-space cap as in renderList — 6 spaces would be a code block
  const pad = " ".repeat(Math.min(marker.length, 4));
  return `\n\n${marker}${inner.split("\n").join(`\n${pad}`)}\n\n`;
}

function renderImg(el: Element, opts: MdOptions): string {
  const src = el.attrs["src"] ?? "";
  // OneNote fills alt with OCR output ("Machine generated alternative
  // text: …", or a bare multi-line/long dump without the prefix) — that
  // is search metadata, not a real caption: keep it in an invisible HTML
  // comment next to the image instead of the visible alt text.
  const rawAlt = el.attrs["alt"] ?? "";
  const meta = isOcrAlt(rawAlt) ? rawAlt.trim() : "";
  const alt = meta ? "" : rawAlt;
  const comment = meta ? ` <!-- onenote-image-alt: ${htmlCommentText(meta)} -->` : "";
  if (!src) return alt ? escapeMd(alt) + comment : comment.trim() ? comment.trim() : "";
  const resolved = opts.imageResolver?.(src, alt);
  return (resolved ?? `![${alt}](${src})`) + comment;
}

function renderAnchor(el: Element, opts: MdOptions): string {
  const href = el.attrs["href"] ?? "";
  // A link wrapping ONLY an image whose src resolves to a local file (e.g.
  // a .mht-embedded image whose href is its original remote URL): emit
  // just the image — [![alt](local)](dead-remote-url) renders broken in
  // some Markdown previewers.
  const imgChild = el.children.find(
    (c): c is Element => c.type === "element" && c.name === "img",
  );
  const onlyImg =
    imgChild &&
    el.children.every(
      (c) => c === imgChild || (c.type === "text" && !/\S/.test((c as Text).text.replace(/[\s\u00a0]/g, ""))),
    );
  if (imgChild && onlyImg) {
    const resolved = opts.imageResolver?.(imgChild.attrs["src"] ?? "", imgChild.attrs["alt"] ?? "");
    if (resolved) return render(imgChild, opts);
  }
  const text = renderChildren(el.children, opts).trim() || href;
  if (!href) return text;
  const resolved = opts.linkResolver?.(href, text);
  if (resolved) return resolved;
  // Link text identical to the URL (OneNote's "From <url>" cite) — emit
  // the bare URL: with the surrounding < > it is a CommonMark autolink,
  // and GFM autolinks bare URLs anyway, instead of noisy [url](url).
  if (text === href && !/\s/.test(href)) return href;
  return mdLink(text, href);
}

/** File attachment placeholder: <object data-attachment="f.txt" data=".../$value">. */
function renderAttachmentObject(el: Element, opts: MdOptions): string {
  const href = el.attrs["data"] ?? "";
  const name = el.attrs["data-attachment"] ?? "";
  if (!href) return name ? escapeMd(name) : "";
  const label = name || href;
  const resolved = opts.linkResolver?.(href, label);
  if (resolved) return resolved;
  return mdLink(label, href);
}

function renderBlockquote(el: Element, opts: MdOptions): string {
  const inner = renderChildren(el.children, opts).replace(/^\n+|\n+$/g, "");
  return `\n\n${inner.split("\n").map((l) => (l ? `> ${l}` : ">")).join("\n")}\n\n`;
}

function renderHeading(el: Element, opts: MdOptions): string {
  const level = Number(el.name[1]);
  const inner = renderChildren(el.children, opts).replace(/\n/g, " ").trim();
  return `\n\n${"#".repeat(level)} ${inner}\n\n`;
}

/** Absolutely positioned OneNote block → own paragraph behind a `---` separator. */
function renderPositionedBlock(el: Element, opts: MdOptions): string {
  if (isMonoBlock(el)) return monoBlockMd(el);
  // Web page pasted into OneNote (has a "From <url>" cite): keep the raw
  // HTML so the Markdown viewer renders it with its original styling.
  const pasteUrl = webPasteUrl(el);
  if (pasteUrl !== null) return webPasteMd(el, pasteUrl, opts.resourceUrlResolver);
  const inner = blockInner(el, opts);
  // A block that contains only attachment cross-links adds nothing — the
  // trailing "## Attachments" section already lists them.
  if (!inner || ATTACHMENT_LINK_ONLY.test(inner)) return "";
  return `\n\n---\n\n${inner}\n\n`;
}

function renderBlock(el: Element, opts: MdOptions): string {
  // .mht web-archive exports mark list items with a hanging indent — render
  // them as real list items (task items when they lead with a To-Do image)
  if (hangingIndentLevel(el) !== null) return renderHangingItem(el, opts);
  if (el.name !== "pre" && isMonoBlock(el)) return monoBlockMd(el);
  const pasteUrl = webPasteUrl(el);
  if (pasteUrl !== null) return webPasteMd(el, pasteUrl, opts.resourceUrlResolver);
  const inner = blockInner(el, opts);
  if (ATTACHMENT_LINK_ONLY.test(inner)) return "";
  // a paragraph with only whitespace/&nbsp; content is an intentional blank
  // line in OneNote (e.g. <p><span>&#160;</span></p>) — keep it as a
  // blank-line marker so cleanup does not absorb it
  if (!inner.replace(/&nbsp;|\s/g, "")) return "\n\n\n";
  return `\n\n${inner}\n\n`;
}

export function renderChildren(children: Node[], opts: MdOptions): string {
  let out = "";
  const hanging = { last: -1 };
  for (const child of children) {
    let r = render(child, opts);
    // Text right after a block-level sibling: its leading whitespace is
    // inter-tag noise, not indentation — drop it.
    if (child.type === "text" && /\n\n$/.test(out)) r = r.replace(/^[ \t]+/, "");
    r = trackHangingSibling(child, r, hanging);
    out += r;
  }
  return out;
}

/**
 * Render a block's children. In OneNote, plain paragraphs that follow a list
 * inside the same positioned block are visually continuation text of that
 * list (Graph's HTML flattens them out of the <li>s) — render them as
 * indented lines right after the list instead of top-level paragraphs.
 */
export function renderContainerChildren(el: Element, opts: MdOptions): string {
  const kids = el.children;
  let lastList = -1;
  kids.forEach((c, i) => {
    if (c.type === "element" && (c.name === "ul" || c.name === "ol")) lastList = i;
  });
  if (lastList < 0) return renderChildrenMergingMonoRuns(kids, opts);
  let out = "";
  out += renderChildrenMergingMonoRuns(kids.slice(0, lastList + 1), opts);
  // Continuation run: <p>/<br> elements after the list — OneNote shows them
  // indented under the list; render as tight indented lines (br = blank line).
  const lines: string[] = [];
  for (let i = lastList + 1; i < kids.length; i++) {
    const c = kids[i];
    if (c.type === "element" && c.name === "br") {
      lines.push("");
      continue;
    }
    if (c.type === "element" && c.name === "p") {
      if (hangingIndentLevel(c) !== null) {
        // a hanging-indent paragraph after a list is a new list item, not a
        // continuation — render it with its own marker and level (trim only
        // the surrounding newlines so the level's leading spaces survive)
        const item = renderHangingItem(c, opts).replace(/^\n+|\n+$/g, "");
        if (item) lines.push(...item.split("\n"));
        continue;
      }
      const inner = blockInner(c, opts);
      if (inner) lines.push(...inner.split("\n").map((l) => (l ? "  " + l : l)));
      continue;
    }
    out += render(c, opts);
  }
  if (lines.length > 0) out += "\n" + lines.join("\n") + "\n";
  return out;
}

/**
 * Renders children, merging a maximal run of adjacent monospace blocks
 * (OneNote marks code line by line — each line its own Consolas <p>) into
 * ONE fenced block, so a marked multi-line snippet stays one code block.
 */
export function renderChildrenMergingMonoRuns(children: Node[], opts: MdOptions): string {
  let out = "";
  let i = 0;
  const hanging = { last: -1 };
  while (i < children.length) {
    const c = children[i];
    if (c.type === "element" && (BLOCK.has(c.name) || c.name === "pre") && isMonoBlock(c)) {
      const run: Element[] = [c];
      let j = i + 1;
      while (j < children.length) {
        const n = children[j];
        if (n.type === "text" && !/\S/.test(n.text)) {
          j++; // inter-tag whitespace between blocks
          continue;
        }
        if (n.type === "element" && (BLOCK.has(n.name) || n.name === "pre") && isMonoBlock(n)) {
          run.push(n);
          j++;
          continue;
        }
        break;
      }
      const code = run.map((e) => rawCodeText(e).replace(/\n+$/, "")).join("\n");
      out += `\n\n\`\`\`\n${code}\n\`\`\`\n\n`;
      i = j;
      continue;
    }
    let r = render(c, opts);
    // Text right after a block-level sibling: its leading whitespace is
    // inter-tag noise, not indentation — drop it.
    if (c.type === "text" && /\n\n$/.test(out)) r = r.replace(/^[ \t]+/, "");
    r = trackHangingSibling(c, r, hanging);
    out += r;
    i++;
  }
  return out;
}

/** Rendered inner text of a block, with its intentional leading indent kept. */
export function blockInner(el: Element, opts: MdOptions): string {
  let inner = renderContainerChildren(el, opts).trim();
  if (!inner) return "";
  if (el.name === "div" || el.name === "p") {
    // A backgrounded div/p is a OneNote callout/note box → Obsidian callout.
    // (No &nbsp; indent on top: it would sit before the `>` and break the
    // blockquote.)
    if (blockBackground(el)) return calloutMd(inner);
    // A margin-left on the block indents the whole block (Graph drops tab
    // indents on paragraphs, but block-level margin-left survives).
    inner = indentLines(inner, indentLevel(el));
  }
  const indent = leadingContentIndent(el);
  return indent ? indent + inner : inner;
}

/**
 * Leading indentation (spaces) of a block's first content text node — OneNote
 * uses literal leading spaces for visual indentation (e.g. SQL continuation
 * lines); inter-tag noise (`\r\n\t`) has no spaces left after stripping
 * newlines/tabs, so it is not mistaken for indentation.
 */
export function leadingContentIndent(el: Element): string {
  const firstText = (node: Node): string | null => {
    if (node.type !== "element") return null;
    for (const child of node.children) {
      if (child.type === "text") {
        if (/\S/.test(child.text)) {
          const m = /^[ \t]+/.exec(child.text);
          return m ? m[0].replace(/[\r\n\t]/g, "") : "";
        }
      } else {
        const found = firstText(child);
        if (found !== null) return found;
      }
    }
    return null;
  };
  return firstText(el) ?? "";
}

/**
 * True when every piece of visible text in a block sits in a monospace
 * context (Consolas-style font, <code>/<tt>/…) — i.e. the user pasted code
 * into OneNote. Bare text directly under the block disqualifies it (OneNote
 * always wraps pasted code in styled spans).
 */
export function isMonoBlock(el: Element): boolean {
  let sawText = false;
  // monoCtx: an ancestor (up to the block root) is already monospace, so
  // nested unstyled spans still count as code.
  const walk = (node: Element, monoCtx: boolean): boolean => {
    const monoHere = monoCtx || styleOf(node).mono;
    for (const child of node.children) {
      if (child.type === "text") {
        if (/\S/.test(child.text)) {
          // bare text directly under the block root is not code (OneNote
          // wraps pasted code in styled spans)
          if (node === el || !monoHere) return false;
          sawText = true;
        }
      } else {
        if (SKIP.has(child.name)) continue;
        if (BLOCK.has(child.name) || child.name === "ul" || child.name === "ol" || child.name === "table") {
          // nested block — only counts if it is itself fully mono
          if (!isMonoBlock(child)) return false;
          if (/\S/.test(rawText(child))) sawText = true;
          continue;
        }
        if (!walk(child, monoHere)) return false;
      }
    }
    return true;
  };
  return walk(el, false) && sawText;
}

/** Renders an all-monospace block as a fenced code block (language added later by code-lang). */
export function monoBlockMd(el: Element): string {
  const code = rawCodeText(el).replace(/\n+$/, "");
  return `\n\n\`\`\`\n${code}\n\`\`\`\n\n`;
}
