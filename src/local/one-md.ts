// Renders a parsed OneNote page (one-model.ts) to Markdown (GFM) + asset list.
// Pure function: no filesystem access, easy to test.
//
// Ported/adapted from the MIT-licensed github.com/bonzewu/onenote (© 2026 bonzewu),
// adjusted to this project's output conventions (frontmatter block, _images/_attachments).

import { Buffer } from "node:buffer";
import { frontmatterBlock } from "../frontmatter.ts";
import type {
  Attachment,
  Block,
  Image,
  OutlineItem,
  Page,
  PageElement,
  Paragraph,
  Table,
  TableCell,
  TextRun,
  Unsupported,
} from "./one-model.ts";
import { sanitizePathComponent } from "../sanitize.ts";

export interface RenderedPage {
  markdown: string;
  assets: { relativePath: string; data: Buffer }[];
}

export interface RenderPageOptions {
  /** Directory for this page's assets, relative to the section dir (e.g. "_images"). */
  imageDir: string;
  attachmentDir: string;
  /** Base name of the page file, used to prefix asset names. */
  pageBase: string;
  section?: string;
  notebook?: string;
  frontmatter?: boolean;
}

const URL_RE = /(?:https?|ftp):\/\/[^\s<>"]+|www\.[^\s<>"]+/gi;
const INLINE_SPECIAL = /([\\`*_\[\]~]|<(?=[A-Za-z/!?]))/g;
const LINE_START_SYMBOL = /^(\s*)([#>+=-])(?=\s|$)/;
const LINE_START_NUMBER = /^(\s*\d+)([.)])(?=\s|$)/;
const HEADING_STYLE = /^h([1-6])$/;
const LEADING_WS = /^[ \t]+/;

/** Escapes Markdown special chars but leaves URLs untouched (GFM auto-links them). */
export function escapeText(text: string): string {
  let out = "";
  let pos = 0;
  for (const m of text.matchAll(URL_RE)) {
    out += text.slice(pos, m.index).replace(INLINE_SPECIAL, "\\$1") + m[0];
    pos = m.index + m[0].length;
  }
  return out + text.slice(pos).replace(INLINE_SPECIAL, "\\$1");
}

/** Prevents a plain paragraph start from being read as heading/list/quote. */
export function escapeLineStart(line: string): string {
  return line.replace(LINE_START_SYMBOL, (_m, ws: string, sym: string) => `${ws}\\${sym}`).replace(
    LINE_START_NUMBER,
    (_m, num: string, dot: string) => `${num}\\${dot}`,
  );
}

/** Leading whitespace becomes &nbsp; so 4+ spaces aren't parsed as a code block. */
export function preserveIndentation(line: string): string {
  return line.replace(LEADING_WS, (m) => "&nbsp;".repeat(m.replace(/\t/g, "    ").length));
}

function formatLinkDestination(url: string): string {
  return /[\s()<>]/.test(url) ? `<${url.replace(/>/g, "%3E")}>` : url;
}

/** Wraps text in markers, moving surrounding whitespace outside the markers. */
function wrap(text: string, open: string, close: string): string {
  const stripped = text.trim();
  if (!stripped) return text;
  const lead = text.slice(0, text.length - text.trimStart().length);
  const trail = text.slice(text.trimEnd().length);
  return `${lead}${open}${stripped}${close}${trail}`;
}

export function renderRun(run: TextRun): string {
  let text = escapeText(run.text);
  if (run.bold) text = wrap(text, "**", "**");
  if (run.italic) text = wrap(text, "*", "*");
  if (run.strikethrough) text = wrap(text, "~~", "~~");
  if (run.underline && !run.hyperlink) text = wrap(text, "<u>", "</u>");
  if (run.superscript) text = wrap(text, "<sup>", "</sup>");
  if (run.subscript) text = wrap(text, "<sub>", "</sub>");

  const url = run.hyperlink;
  if (url && !url.startsWith("#")) {
    if (!run.text.trim()) {
      return /^[a-z][a-z0-9+.-]*:/i.test(url) ? `${run.text}<${url}>` : run.text;
    }
    if (run.text.trim() === url && URL_RE.test(url)) {
      URL_RE.lastIndex = 0;
      return text; // display text is the URL — GFM auto-links it
    }
    return wrap(text, "[", `](${formatLinkDestination(url)})`);
  }
  return text;
}

export function renderInline(runs: TextRun[]): string {
  return runs.map(renderRun).join("");
}

/** Paragraph → lines; OneNote soft line breaks become trailing backslashes. */
export function renderParagraphLines(paragraph: Paragraph): string[] {
  const text = renderInline(paragraph.runs);
  const lines: string[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+$/, "");
    if (line || (lines.length > 0 && lines[lines.length - 1])) lines.push(line);
  }
  while (lines.length > 0 && !lines[lines.length - 1]) lines.pop();
  if (lines.length === 0) return [];
  const safe = lines.map((l) => preserveIndentation(escapeLineStart(l)));
  switch (paragraph.style) {
    case "code":
      return safe.map((l) => (l ? `\`${l}\`` : ""));
    case "quote":
      return safe.map((l) => `> ${l}`);
    case "cite":
      return safe.map((l) => wrap(l, "*", "*"));
    default:
      return safe.map((l, i) => (l && i + 1 < safe.length && safe[i + 1] ? `${l}\\` : l));
  }
}

function headingLevel(paragraph: Paragraph): number | null {
  const m = HEADING_STYLE.exec(paragraph.style ?? "");
  // the page title already uses H1, so OneNote "Heading 1" maps to H2
  return m ? Math.min(Number(m[1]) + 1, 6) : null;
}

// ---------------------------------------------------------------------------
// Asset allocation
// ---------------------------------------------------------------------------

class AssetAllocator {
  private readonly opts: RenderPageOptions;
  private readonly kind: "image" | "attachment";
  private readonly used = new Set<string>();
  readonly assets: { relativePath: string; data: Buffer }[] = [];
  constructor(opts: RenderPageOptions, kind: "image" | "attachment") {
    this.opts = opts;
    this.kind = kind;
  }
  add(data: Buffer, suggestedName: string | null, defaultStem: string, defaultSuffix: string): string {
    const m = /^(.*?)(\.[A-Za-z0-9]{1,8})?$/.exec(suggestedName ?? "");
    // suggestedName comes from an external file — keep it one safe path component
    const stem = sanitizePathComponent(m?.[1] ?? "") || defaultStem;
    const suffix = (m?.[2] ?? defaultSuffix).toLowerCase();
    let name = sanitizePathComponent(`${this.opts.pageBase}_${stem}${suffix}`) || `${defaultStem}${suffix}`;
    for (let i = 2; this.used.has(name.toLowerCase()); i++) name = `${this.opts.pageBase}_${stem}-${i}${suffix}`;
    this.used.add(name.toLowerCase());
    const dir = this.kind === "image" ? this.opts.imageDir : this.opts.attachmentDir;
    const relativePath = `${dir}/${name}`;
    this.assets.push({ relativePath, data });
    return relativePath;
  }
}

// ---------------------------------------------------------------------------
// Block/element renderer
// ---------------------------------------------------------------------------

type Chunk = { kind: "list" | "block"; lines: string[] };

class Renderer {
  private readonly images: AssetAllocator;
  private readonly attachments: AssetAllocator;
  /** Attachments hoisted to the trailing "## Attachments" section (deduped). */
  private readonly hoisted: { label: string; path: string | null }[] = [];
  private readonly hoistedSeen = new Set<string>();
  constructor(opts: RenderPageOptions) {
    this.images = new AssetAllocator(opts, "image");
    this.attachments = new AssetAllocator(opts, "attachment");
  }
  get assets() {
    return [...this.images.assets, ...this.attachments.assets];
  }

  image(image: Image): string {
    const name = image.filename ?? `image${image.extension}`;
    if (image.data === null) return `*\[image not included in the backup file: ${escapeText(name)}\]*`;
    const path = this.images.add(image.data, image.filename, "image", image.extension);
    const alt = escapeText(image.altText ?? image.filename ?? "image").replace(/\n/g, " ").trim();
    return `![${alt}](${formatLinkDestination(path)})`;
  }

  attachment(att: Attachment): string {
    const label = escapeText(att.filename);
    if (att.data === null) {
      this.hoist(att.filename, null);
      return `*[${label} — not included in the backup file](#attachments)*`;
    }
    const path = this.attachments.add(att.data, att.filename, "attachment", "");
    this.hoist(att.filename, path);
    // inline spot keeps only a cross-link; the file is listed in the section
    return `[${label}](#attachments)`;
  }

  private hoist(label: string, path: string | null): void {
    const key = `${label}${path ?? ""}`;
    if (this.hoistedSeen.has(key)) return;
    this.hoistedSeen.add(key);
    this.hoisted.push({ label, path });
  }

  /** Trailing "## Attachments" section, same shape as the Graph/.mht export. */
  attachmentsSection(): string {
    if (this.hoisted.length === 0) return "";
    const items = this.hoisted.map((h) => {
      const label = h.label.replace(/\[/g, "\\[").replace(/\]/g, "\\]");
      return h.path
        ? `- [${label}](${formatLinkDestination(h.path)})`
        : `- ${label} — not included in the backup file`;
    });
    return `## Attachments\n\n${items.join("\n")}`;
  }

  private static unsupported(item: Unsupported): string {
    return `*\[not exported: ${escapeText(item.label)}\]*`;
  }

  private cellText(cell: TableCell): string {
    const parts: string[] = [];
    const visit = (items: OutlineItem[], depth: number): void => {
      for (const item of items) {
        let prefix = "　".repeat(depth) + (item.listMarker || depth > 0 ? "• " : "");
        for (const block of item.content) {
          const text = this.inlineBlock(block);
          if (text) {
            parts.push(prefix + text);
            prefix = "　".repeat(depth);
          }
        }
        visit(item.children, depth + 1);
      }
    };
    visit(cell.items, 0);
    return parts.map((p) => p.replace(/\|/g, "\\|")).join("<br>");
  }

  private inlineBlock(block: Block): string {
    switch (block.kind) {
      case "paragraph":
        return renderInline(block.runs).trim().replace(/\n/g, "<br>");
      case "image":
        return this.image(block);
      case "attachment":
        return this.attachment(block);
      case "table": {
        // nested tables can't live in a GFM cell — flatten: rows by line, columns by "／"
        const rows = block.rows.map((row) => row.map((c) => this.cellText(c)).filter(Boolean).join(" ／ "));
        return rows.filter(Boolean).join("<br>");
      }
      case "unsupported":
        return Renderer.unsupported(block);
    }
  }

  private table(table: Table): string[] {
    const rows = table.rows.filter((r) => r.length > 0).map((row) => row.map((c) => this.cellText(c)));
    if (rows.length === 0) return [];
    const width = Math.max(...rows.map((r) => r.length));
    const lines = [`| ${rows[0].join(" | ")} |`, `|${" --- |".repeat(width)}`];
    for (const row of rows.slice(1)) {
      const padded = [...row, ...Array.from({ length: width - row.length }, () => "")];
      lines.push(`| ${padded.join(" | ")} |`);
    }
    return lines;
  }

  blockLines(block: Block, topLevel: boolean): string[] {
    switch (block.kind) {
      case "paragraph": {
        const lines = renderParagraphLines(block);
        const level = headingLevel(block);
        if (lines.length > 0 && level !== null) {
          const heading = lines.map((l) => l.replace(/\\$/, "")).join(" ");
          return topLevel ? [`${"#".repeat(level)} ${heading}`] : [wrap(heading, "**", "**")];
        }
        return lines;
      }
      case "image":
        return [this.image(block)];
      case "attachment":
        return [this.attachment(block)];
      case "table":
        return this.table(block);
      case "unsupported":
        return [Renderer.unsupported(block)];
    }
  }

  private static isTable(lines: string[]): boolean {
    return lines.length >= 2 && lines[0].startsWith("|") && lines[1].startsWith("| --- |");
  }

  items(items: OutlineItem[], indent: string, nested: boolean): Chunk[] {
    const chunks: Chunk[] = [];
    let number = 0;
    for (const item of items) {
      const marker = Renderer.marker(item, nested, number + 1);
      if (item.listMarker?.ordered) number += 1;
      else number = 0;

      const blocks = item.content
        .map((b) => this.blockLines(b, !marker && !indent))
        .filter((lines) => lines.length > 0);

      let childIndent: string;
      if (marker) {
        const continuation = indent + " ".repeat(marker.length);
        const lines: string[] = [];
        blocks.forEach((block, i) => {
          if (i === 0) {
            if (Renderer.isTable(block)) {
              // a GFM table can't share a line with a list marker — start the item empty, then the table
              lines.push(indent + marker.trimEnd());
              lines.push(...block.map((l) => continuation + l));
              return;
            }
            lines.push(indent + marker + block[0]);
            lines.push(...block.slice(1).map((l) => (l ? continuation + l : "")));
          } else {
            lines.push("");
            lines.push(...block.map((l) => (l ? continuation + l : "")));
          }
        });
        if (lines.length === 0) {
          if (item.children.length === 0) continue;
          lines.push(indent + marker.trimEnd());
        }
        chunks.push({ kind: "list", lines });
        childIndent = continuation;
      } else {
        for (const block of blocks) chunks.push({ kind: "block", lines: block.map((l) => (l ? indent + l : "")) });
        childIndent = indent;
      }

      if (item.children.length > 0) {
        for (const child of this.items(item.children, childIndent, true)) {
          chunks.push({ kind: item.listMarker || marker ? "list" : child.kind, lines: child.lines });
        }
      }
    }
    return chunks;
  }

  private static marker(item: OutlineItem, nested: boolean, number: number): string {
    const checkbox = item.tags.find((t) => t.isCheckbox);
    if (checkbox) return checkbox.completed ? "- [x] " : "- [ ] ";
    if (item.listMarker) return item.listMarker.ordered ? `${number}. ` : "- ";
    // OneNote allows indented paragraphs without a bullet; Markdown can't indent
    // plain paragraphs, so keep the level as a list
    return nested ? "- " : "";
  }

  element(element: PageElement): Chunk[] {
    switch (element.kind) {
      case "outline":
        return this.items(element.items, "", false);
      case "image":
        return [{ kind: "block", lines: [this.image(element)] }];
      case "attachment":
        return [{ kind: "block", lines: [this.attachment(element)] }];
      case "unsupported":
        return [{ kind: "block", lines: [Renderer.unsupported(element)] }];
    }
  }
}

function joinChunks(chunks: Chunk[]): string {
  const out: string[] = [];
  let prevKind: string | null = null;
  for (const { kind, lines } of chunks) {
    if (!lines.some((l) => l.trim())) continue;
    if (out.length > 0) out.push(kind === "list" && prevKind === "list" ? "\n" : "\n\n");
    out.push(lines.join("\n"));
    prevKind = kind;
  }
  return out.join("");
}

function isoOrNull(d: Date | null): string | undefined {
  return d ? d.toISOString() : undefined;
}

/** Renders one page to markdown + the assets it references. */
export function renderOnePage(page: Page, opts: RenderPageOptions): RenderedPage {
  const renderer = new Renderer(opts);
  const chunks: Chunk[] = [{ kind: "block", lines: [`# ${escapeText(page.title)}`] }];
  if (page.warnings.some((w) => w.startsWith("page content is not in this file"))) {
    chunks.push({ kind: "block", lines: ["> The content of this page is not in the backup file; only the title was kept."] });
  }
  for (const el of page.elements) chunks.push(...renderer.element(el));
  let body = joinChunks(chunks).trimEnd();
  const attachmentsSection = renderer.attachmentsSection();
  if (attachmentsSection) body = `${body}\n\n${attachmentsSection}`;

  let markdown: string;
  if (opts.frontmatter ?? true) {
    const fm = frontmatterBlock(
      {
        id: "",
        title: page.title,
        createdDateTime: isoOrNull(page.created),
        lastModifiedDateTime: isoOrNull(page.modified),
      },
      [],
    );
    markdown = `${fm}\n\n${body}\n`;
  } else {
    markdown = `${body}\n`;
  }
  return { markdown, assets: renderer.assets };
}
