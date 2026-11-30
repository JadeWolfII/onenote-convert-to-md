// Pragmatic HTML → Markdown converter for OneNote page HTML.
//
// OneNote page HTML is well-formed but full of inline styles and data-*
// attributes. We don't aim for pixel-perfect output: headings, paragraphs,
// bold/italic/underline/strike (tags and CSS), links, images, lists, tables,
// blockquotes and code blocks are converted; everything else keeps its text.

export interface MdOptions {
  /**
   * Maps an image `src` to the Markdown to emit for it (e.g. a rewritten
   * local path). Receives the alt text. Return null to fall back to the
   * original src.
   */
  imageResolver?: (src: string, alt: string) => string | null;
  /**
   * Maps a link `href` to the Markdown to emit for it (e.g. a rewritten
   * local attachment path). Receives the link text. Return null to fall
   * back to the original href.
   */
  linkResolver?: (href: string, text: string) => string | null;
  /**
   * Maps a downloadable attachment (Graph resource URL) to its local
   * Markdown path. When this returns a path, the link is not rendered
   * inline: a cross-link to the `## Attachments` section is emitted in its
   * place, and the attachment is listed at the end of the document.
   */
  attachmentResolver?: (href: string, text: string) => string | null;
}

interface Element {
  type: "element";
  name: string;
  attrs: Record<string, string>;
  children: Node[];
}

interface Text {
  type: "text";
  text: string;
}

type Node = Element | Text;

const VOID = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr",
]);

const SKIP = new Set(["script", "style", "head", "title", "meta", "link", "noscript", "template"]);

const HEADINGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);

const BLOCK = new Set([
  "address", "article", "aside", "blockquote", "details", "div", "dl",
  "fieldset", "figcaption", "figure", "footer", "form", "header", "li",
  "main", "nav", "ol", "p", "pre", "section", "table", "ul", "tr",
  "body", "html", "#root",
]);

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
};

/**
 * Percent-encodes a relative path for use as a Markdown link target
 * (`_images/Plex problem (1).png` → `_images/Plex%20problem%20%281%29.png`),
 * keeping the `/` separators.
 */
export function encodeMdPath(relPath: string): string {
  return relPath
    .split("/")
    .map((segment) =>
      encodeURIComponent(segment).replace(
        /[!'()*]/g,
        (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
      ),
    )
    .join("/");
}

export function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, body: string) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X"
        ? parseInt(body.slice(2), 16)
        : parseInt(body.slice(1), 10);
      return Number.isNaN(code) ? m : String.fromCodePoint(code);
    }
    return NAMED_ENTITIES[body] ?? m;
  });
}

function parseAttrs(input: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][a-zA-Z0-9_:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input)) !== null) {
    const value = m[2] ?? m[3] ?? m[4] ?? "";
    attrs[m[1].toLowerCase()] = decodeEntities(value);
  }
  return attrs;
}

/** Finds the `>` closing a tag, skipping quoted attribute values. */
function findTagEnd(html: string, from: number): number {
  let quote = "";
  for (let i = from + 1; i < html.length; i++) {
    const ch = html[i];
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

export function parseHtml(html: string): Element {
  const root: Element = { type: "element", name: "#root", attrs: {}, children: [] };
  const stack: Element[] = [root];
  const top = () => stack[stack.length - 1];
  const pushText = (raw: string) => {
    if (raw) top().children.push({ type: "text", text: decodeEntities(raw) });
  };

  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      pushText(html.slice(i));
      break;
    }
    if (lt > i) pushText(html.slice(i, lt));
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      i = end === -1 ? html.length : end + 3;
      continue;
    }
    if (html.startsWith("<!", lt) || html.startsWith("<?", lt)) {
      const end = html.indexOf(">", lt);
      i = end === -1 ? html.length : end + 1;
      continue;
    }
    const gt = findTagEnd(html, lt);
    if (gt === -1) {
      pushText(html.slice(lt));
      break;
    }
    const tag = html.slice(lt + 1, gt);
    i = gt + 1;
    if (tag.startsWith("/")) {
      const name = tag.slice(1).trim().toLowerCase();
      for (let s = stack.length - 1; s > 0; s--) {
        if (stack[s].name === name) {
          stack.length = s;
          break;
        }
      }
      continue;
    }
    const selfClosing = tag.endsWith("/");
    const body = selfClosing ? tag.slice(0, -1) : tag;
    const m = /^([a-zA-Z][a-zA-Z0-9-]*)/.exec(body);
    if (!m) continue;
    const name = m[1].toLowerCase();
    const el: Element = { type: "element", name, attrs: parseAttrs(body.slice(m[1].length)), children: [] };
    top().children.push(el);
    if (!selfClosing && !VOID.has(name)) stack.push(el);
  }
  return root;
}

/** Escapes characters that would otherwise be interpreted as Markdown. */
function escapeMd(text: string): string {
  return text.replace(/([\\`*_[\]])/g, "\\$1");
}

/**
 * Normalize a text node: whitespace runs containing a newline are inter-tag
 * noise and collapse to one space (as do runs at the node's edges); a run of
 * 2+ literal spaces between words is intentional OneNote alignment — keep it
 * visible in Markdown as &nbsp; entities, since renderers collapse plain
 * spaces.
 */
function normalizeText(text: string): string {
  const collapsed = text.replace(/\s*\n\s*/g, " ").replace(/^ +| +$/g, " ");
  return escapeMd(collapsed)
    // OneNote encodes a soft line break / inline-object placeholder as
    // &#xFFFC; (decoded to U+FFFC) — render it as a real line break so e.g.
    // pasted code keeps one statement per line instead of one long line
    // with ￼ glyphs (case_7, "UTC updates by case-author").
    .replace(/\uFFFC/g, "\n")
    .replace(/\u00A0/g, "&nbsp;") // OneNote encodes indent/blank lines as &#160;
    .replace(/(?<=\S) {2,}(?=\S)/g, (m) => "&nbsp;".repeat(m.length));
}

interface Style {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
}

function styleOf(el: Element): Style {
  const style: Style = { bold: false, italic: false, underline: false, strike: false };
  if (el.name === "b" || el.name === "strong") style.bold = true;
  if (el.name === "i" || el.name === "em") style.italic = true;
  if (el.name === "u" || el.name === "ins") style.underline = true;
  if (el.name === "s" || el.name === "strike" || el.name === "del") style.strike = true;
  const css = el.attrs["style"] ?? "";
  if (/font-weight\s*:\s*(bold|[7-9]00)/i.test(css)) style.bold = true;
  if (/font-style\s*:\s*italic/i.test(css)) style.italic = true;
  const deco = /text-decoration(?:-line)?\s*:\s*([^;]+)/i.exec(css);
  if (deco) {
    if (/underline/.test(deco[1])) style.underline = true;
    if (/line-through/.test(deco[1])) style.strike = true;
  }
  return style;
}

function wrap(text: string, style: Style): string {
  if (!text.trim()) return text;
  if (style.strike) text = `~~${text}~~`;
  if (style.bold) text = `**${text}**`;
  if (style.italic) text = `*${text}*`;
  if (style.underline) text = `<u>${text}</u>`;
  return text;
}

function renderChildren(children: Node[], opts: MdOptions): string {
  let out = "";
  for (const child of children) {
    let r = render(child, opts);
    // Text right after a block-level sibling: its leading whitespace is
    // inter-tag noise, not indentation — drop it.
    if (child.type === "text" && /\n\n$/.test(out)) r = r.replace(/^[ \t]+/, "");
    out += r;
  }
  return out;
}

function rawText(node: Node): string {
  if (node.type === "text") return node.text;
  return node.children.map(rawText).join("");
}

function renderList(el: Element, opts: MdOptions): string {
  const ordered = el.name === "ol";
  const startAttr = parseInt(el.attrs["start"] ?? "1", 10);
  const start = Number.isNaN(startAttr) ? 1 : startAttr;
  const lines: string[] = [];
  let idx = 0;
  for (const child of el.children) {
    if (child.type !== "element") continue;
    if (child.name === "li") {
      lines.push(renderListItem(child, ordered ? `${start + idx}. ` : "- ", opts));
      idx++;
    } else if (!SKIP.has(child.name)) {
      // OneNote can nest non-<li> elements directly inside a list (e.g. a
      // pasted <img> as a child of <ul>) — render them in place so they are
      // not lost (case_9, case-page: image downloaded but never referenced).
      const r = render(child, opts).trim();
      if (r) lines.push(r);
    }
  }
  if (lines.length === 0) return "";
  return `\n\n${lines.join("\n")}\n\n`;
}

function renderListItem(li: Element, marker: string, opts: MdOptions): string {
  // To-do list item: data-tag on the <li> or on a child <p>.
  const tag =
    li.attrs["data-tag"] ??
    (li.children.find(
      (c): c is Element => c.type === "element" && /^to-do/i.test(c.attrs["data-tag"] ?? ""),
    ) as Element | undefined)?.attrs["data-tag"] ??
    "";
  const toDo = /^to-do(:completed)?$/i.exec(tag);
  if (toDo) marker += /completed/i.test(toDo[1] ?? "") ? "[x] " : "[ ] ";
  // Normalize item content: drop blank/whitespace-only lines (OneNote
  // emits whitespace-only text nodes around nested lists) but keep the
  // leading indent of nested list markers, then re-indent uniformly below.
  let content = renderChildren(li.children, opts)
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

function renderTable(el: Element, opts: MdOptions): string {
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
      // Obsidian renders as a line break inside the cell (case_8, "Server").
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

function render(el: Element, opts: MdOptions): string;
function render(node: Node, opts: MdOptions): string;
function render(node: Node, opts: MdOptions): string {
  if (node.type === "text") return normalizeText(node.text);
  const el = node;
  if (SKIP.has(el.name)) return "";
  // OneNote to-do items carry data-tag="to-do" / "to-do:completed" — render
  // as a Markdown task list item; consecutive items are joined by cleanup.
  const toDo = /^to-do(:completed)?$/i.exec(el.attrs["data-tag"] ?? "");
  if (toDo) {
    const inner = renderChildren(el.children, opts).trim().replace(/\n{2,}/g, "\n");
    if (!inner) return "";
    const marker = /completed/i.test(toDo[1] ?? "") ? "- [x] " : "- [ ] ";
    // same 4-space cap as in renderList — 6 spaces would be a code block
    const pad = " ".repeat(Math.min(marker.length, 4));
    return `\n\n${marker}${inner.split("\n").join(`\n${pad}`)}\n\n`;
  }
  switch (el.name) {
    case "br":
      return "\n";
    case "hr":
      return "\n\n---\n\n";
    case "img": {
      const src = el.attrs["src"] ?? "";
      // OneNote fills alt with OCR output ("Machine generated alternative
      // text: …") — that is noise, not a real caption: drop it.
      const rawAlt = el.attrs["alt"] ?? "";
      const alt = /^machine generated alternative text/i.test(rawAlt.trim()) ? "" : rawAlt;
      if (!src) return alt ? escapeMd(alt) : "";
      const resolved = opts.imageResolver?.(src, alt);
      return resolved ?? `![${alt}](${src})`;
    }
    case "a": {
      const href = el.attrs["href"] ?? "";
      const text = renderChildren(el.children, opts).trim() || href;
      if (!href) return text;
      const resolved = opts.linkResolver?.(href, text);
      if (resolved) return resolved;
      // Link text identical to the URL (OneNote's "From <url>" cite) — emit
      // the bare URL: with the surrounding < > it is a CommonMark autolink,
      // and GFM autolinks bare URLs anyway, instead of noisy [url](url).
      if (text === href && !/\s/.test(href)) return href;
      return `[${text.replace(/\[/g, "\\[").replace(/\]/g, "\\]")}](${href})`;
    }
    case "object": {
      // File attachment placeholder: <object data-attachment="f.txt" data=".../$value">
      const href = el.attrs["data"] ?? "";
      const name = el.attrs["data-attachment"] ?? "";
      if (!href) return name ? escapeMd(name) : "";
      const label = name || href;
      const resolved = opts.linkResolver?.(href, label);
      if (resolved) return resolved;
      return `[${label.replace(/\[/g, "\\[").replace(/\]/g, "\\]")}](${href})`;
    }
    case "pre": {
      const code = rawText(el).replace(/\n$/, "");
      return `\n\n\`\`\`\n${code}\n\`\`\`\n\n`;
    }
    case "code":
      return `\`${rawText(el).trim()}\``;
    case "blockquote": {
      const inner = renderChildren(el.children, opts).replace(/^\n+|\n+$/g, "");
      return `\n\n${inner.split("\n").map((l) => (l ? `> ${l}` : ">")).join("\n")}\n\n`;
    }
    case "ul":
    case "ol":
      return renderList(el, opts);
    case "table":
      return renderTable(el, opts);
  }
  if (HEADINGS.has(el.name)) {
    const level = Number(el.name[1]);
    const inner = renderChildren(el.children, opts).replace(/\n/g, " ").trim();
    return `\n\n${"#".repeat(level)} ${inner}\n\n`;
  }
  // OneNote places each note block in an absolutely positioned element —
  // render every such block as its own paragraph, separated from the
  // previous block by a horizontal line, even for inline tags.
  const positioned = /position\s*:\s*(absolute|fixed)/i.test(el.attrs["style"] ?? "");
  if (positioned) {
    const inner = blockInner(el, opts);
    // A block that contains only attachment cross-links adds nothing — the
    // trailing "## Attachments" section already lists them.
    if (!inner || ATTACHMENT_LINK_ONLY.test(inner)) return "";
    return `\n\n---\n\n${inner}\n\n`;
  }
  if (BLOCK.has(el.name)) {
    const inner = blockInner(el, opts);
    if (ATTACHMENT_LINK_ONLY.test(inner)) return "";
    // a paragraph with only whitespace/&nbsp; content is an intentional blank
    // line in OneNote (e.g. <p><span>&#160;</span></p>) — keep it as a
    // blank-line marker so cleanup does not absorb it
    if (!inner.replace(/&nbsp;|\s/g, "")) return "\n\n\n";
    return `\n\n${inner}\n\n`;
  }
  // Inline element (span, font, small, ...) — honor inline styles.
  const inner = renderChildren(el.children, opts);
  return wrap(inner, styleOf(el));
}

/** Matches a block consisting solely of hoisted-attachment cross-links. */
const ATTACHMENT_LINK_ONLY = /^(?:\[[^\]]*\]\(#attachments\)\s*)+$/;

/**
 * Leading indentation (spaces) of a block's first content text node — OneNote
 * uses literal leading spaces for visual indentation (e.g. SQL continuation
 * lines); inter-tag noise (`\r\n\t`) has no spaces left after stripping
 * newlines/tabs, so it is not mistaken for indentation.
 */
function leadingContentIndent(el: Element): string {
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

/** Rendered inner text of a block, with its intentional leading indent kept. */
function blockInner(el: Element, opts: MdOptions): string {
  const inner = renderContainerChildren(el, opts).trim();
  if (!inner) return "";
  const indent = leadingContentIndent(el);
  return indent ? indent + inner : inner;
}

/**
 * Render a block's children. In OneNote, plain paragraphs that follow a list
 * inside the same positioned block are visually continuation text of that
 * list (Graph's HTML flattens them out of the <li>s) — render them as
 * indented lines right after the list instead of top-level paragraphs.
 */
function renderContainerChildren(el: Element, opts: MdOptions): string {
  const kids = el.children;
  let lastList = -1;
  kids.forEach((c, i) => {
    if (c.type === "element" && (c.name === "ul" || c.name === "ol")) lastList = i;
  });
  if (lastList < 0) return renderChildren(kids, opts);
  let out = "";
  for (let i = 0; i <= lastList; i++) out += render(kids[i], opts);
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
      const inner = blockInner(c, opts);
      if (inner) lines.push(...inner.split("\n").map((l) => (l ? "  " + l : l)));
      continue;
    }
    out += render(c, opts);
  }
  if (lines.length > 0) out += "\n" + lines.join("\n") + "\n";
  return out;
}

function cleanup(md: string): string {
  md = md
    .replace(/[ \t]+\n/g, "\n")
    // An explicit <br/> between two blocks adds one extra newline on top of
    // the paragraph break (5+ total) — keep it as a blank-line marker so the
    // tight-run merger below does not absorb the intentional empty line.
    .replace(/\n{5,}/g, "\n\n\n")
    .replace(/\n{4,}/g, "\n\n")
    // Indented code-block lines (4+ leading spaces, not a list item) are not
    // entity-decoded by renderers — plain spaces are preserved inside code
    // blocks, so the &nbsp; alignment markers would show literally there.
    .replace(/^(?: {4,}|\t+)(?![-*+] |\d+[.)] )[^\n]*$/gm, (l) => l.replace(/&nbsp;/g, " "))
    // (paragraph-start indentation is preserved on purpose — blockInner
    // keeps the leading spaces of a block's first content line)
    // OneNote may split a list into several blocks — keep items tight:
    // no blank line or --- separator between consecutive list items
    // (a nested item may be indented).
    .replace(/^((?:[-*+]|\d+[.)]) [^\n]*)\n{2,}(?=^[ \t]*(?:[-*+]|\d+[.)]) )/gm, "$1\n")
    .replace(/^((?:[-*+]|\d+[.)]) [^\n]*)\n\n---\n\n(?=^[ \t]*(?:[-*+]|\d+[.)]) )/gm, "$1\n")
    .replace(/(?:---\n\n){2,}/g, "---\n\n")
    .trim()
    .replace(/^---\n\n/, ""); // no separator before the first block
  // Tighten runs of single-line plain paragraphs (unmarked lists, e.g. a
  // column of movie titles, or two Enter-adjacent lines like in "case-page") and
  // runs of indented lines (code blocks, e.g. SQL pasted into OneNote): join
  // them with single newlines so they form one block instead of separate
  // paragraphs with blank lines between. In OneNote, consecutive paragraphs
  // without an empty paragraph between them are adjacent lines, so plain
  // runs of 2+ tighten; code runs still need 3+ to count as one block.
  // Plain/code runs never merge into each other. Headings, list items,
  // separators, images and link-bearing lines are excluded. A block carrying
  // a leading-\n blank-line marker (explicit <br/> or &#160;-only paragraph
  // in OneNote) keeps its extra newline through the join, so intentional
  // blank lines survive tightening.
  const kindOf = (b: string): "plain" | "code" | null => {
    const core = b.replace(/^\n+/, ""); // leading \n = explicit <br/> blank-line marker
    if (core.includes("\n")) return null;
    if (/^[ \t]+/.test(core)) {
      // indented code line (but not a nested list item)
      return /^(?:[-*+] |\d+[.)] )/.test(core.replace(/^[ \t]+/, "")) ? null : "code";
    }
    if (/^(?:#|[-*+] |\d+[.)] |---|!\[)/.test(core) || core.includes("](#")) return null;
    return "plain";
  };
  const out: string[] = [];
  let run: string[] = [];
  let runKind: "plain" | "code" | null = null;
  const flush = () => {
    const minRun = runKind === "code" ? 3 : 2;
    if (runKind && run.length >= minRun) out.push(run.join("\n"));
    else out.push(...run);
    run = [];
    runKind = null;
  };
  for (const block of md.split("\n\n")) {
    const k = kindOf(block);
    if (k !== null && k === runKind) run.push(block);
    else {
      flush();
      if (k !== null) {
        run = [block];
        runKind = k;
      } else out.push(block);
    }
  }
  flush();
  return out.join("\n\n").replace(/\n{3,}/g, "\n\n");
}

export function htmlToMd(html: string, opts: MdOptions = {}): string {
  const root = parseHtml(html);
  const body =
    root.children.find((c): c is Element => c.type === "element" && c.name === "html") ?? root;
  const content =
    body.children.find((c): c is Element => c.type === "element" && c.name === "body") ?? body;

  // Hoist downloadable attachments to a trailing "## Attachments" section;
  // the inline spot keeps a cross-link to it.
  let effective = opts;
  const hoisted: { text: string; path: string }[] = [];
  if (opts.attachmentResolver) {
    const seen = new Set<string>();
    const inner = opts.linkResolver;
    effective = {
      ...opts,
      linkResolver: (href, text) => {
        if (RESOURCE_URL.test(href)) {
          const local = opts.attachmentResolver!(href, text);
          if (local) {
            if (!seen.has(href)) {
              seen.add(href);
              hoisted.push({ text, path: local });
            }
            const label = text.replace(/\[/g, "\\[").replace(/\]/g, "\\]");
            return `[${label}](#attachments)`;
          }
        }
        return inner?.(href, text) ?? null;
      },
    };
  }

  let md = cleanup(renderChildren(content.children, effective));
  if (ATTACHMENT_LINK_ONLY.test(md)) md = ""; // only attachments, no text
  if (hoisted.length === 0) return md;
  const items = hoisted
    .map((h) => {
      const label = h.text.replace(/\[/g, "\\[").replace(/\]/g, "\\]") || h.path;
      return `- [${label}](${h.path})`;
    })
    .join("\n");
  return (md ? `${md}\n\n` : "") + `## Attachments\n\n${items}`;
}

/** Unique `src` values of all <img> tags in the HTML, in document order. */
export function extractImageSrcs(html: string): string[] {
  const root = parseHtml(html);
  const srcs: string[] = [];
  const walk = (node: Element) => {
    for (const child of node.children) {
      if (child.type !== "element") continue;
      if (child.name === "img" && child.attrs["src"]) srcs.push(child.attrs["src"]);
      walk(child);
    }
  };
  walk(root);
  return [...new Set(srcs)];
}

export interface AttachmentLink {
  href: string;
  /** Link text — for OneNote file attachments this is the file name. */
  text: string;
}

/**
 * Graph resource URL, e.g. .../onenote/resources/{id}/content (images) or
 * .../onenote/resources/{id}/$value (file attachments in <object data=...>).
 */
const RESOURCE_URL = /\/resources\/[^/?#]+\/(?:\$value|content)(?:[/?#]|$)/i;

/**
 * Unique downloadable attachment links in the HTML, in document order.
 * OneNote renders file attachments as
 * `<object data-attachment="file.txt" data=".../resources/{id}/$value">`
 * and sometimes as `<a href=".../resources/{id}/content">file.txt</a>`;
 * ordinary web links are not attachments.
 */
export function extractAttachmentLinks(html: string): AttachmentLink[] {
  const root = parseHtml(html);
  const out: AttachmentLink[] = [];
  const seen = new Set<string>();
  const walk = (node: Element) => {
    for (const child of node.children) {
      if (child.type !== "element") continue;
      if (child.name === "a") {
        const href = child.attrs["href"] ?? "";
        if (href && RESOURCE_URL.test(href) && !seen.has(href)) {
          seen.add(href);
          out.push({ href, text: rawText(child).trim() });
        }
      } else if (child.name === "object") {
        const href = child.attrs["data"] ?? "";
        if (href && RESOURCE_URL.test(href) && !seen.has(href)) {
          seen.add(href);
          out.push({ href, text: child.attrs["data-attachment"] ?? "" });
        }
      }
      walk(child);
    }
  };
  walk(root);
  return out;
}
