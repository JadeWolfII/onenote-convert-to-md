import type { Element, Node } from "./types.ts";
import { rawText } from "./text.ts";
/**
 * OneNote stores the picture's OCR text in the img alt attribute (usually
 * prefixed "Machine generated alternative text:", sometimes a bare dump).
 * It is search metadata, not a caption: multi-line or long (>100 chars)
 * alt text is treated as OCR.
 */

/**
 * Raw-HTML rendering of a web-pasted block, wrapped in marker comments:
 * invisible in the rendered page, and code-language detection skips the
 * region (thorough/marked scopes) so the paste is not mis-tagged as code.
 */
export function webPasteMd(el: Element, url: string, resolveUrl?: (url: string) => string | null): string {
  sanitizePasteElement(el); // structural pass: drop active content before serializing
  const raw = sanitizeWebPaste(serializeNode(el, resolveUrl)); // string backstop
  return `\n\n<!-- onenote-web-paste: ${htmlCommentText(url)} -->\n${raw}\n<!-- /onenote-web-paste -->\n\n`;
}

/** Tags removed entirely (children too) from pasted web HTML. */
const DANGEROUS_TAGS = new Set([
  "script", "iframe", "frame", "frameset", "embed", "applet",
  "meta", "base", "link", "form", "input", "button", "textarea", "select",
]);

/** URL-valued attributes whose values must not use a script scheme. */
const URL_ATTRS = new Set(["href", "src", "data", "action", "formaction", "xlink:href", "poster", "background"]);

/**
 * Recursively cleans a parsed web-paste tree: listed tags are removed, `on*`
 * event-handler attributes are stripped, and URL attributes with a script
 * scheme are replaced with "#". Structural (not regex), so quoting style
 * cannot bypass it.
 */
export function sanitizePasteElement(el: Element): void {
  el.children = el.children.filter((c): c is Node => !(c.type === "element" && DANGEROUS_TAGS.has(c.name)));
  for (const key of Object.keys(el.attrs)) {
    const lk = key.toLowerCase();
    if (lk.startsWith("on")) delete el.attrs[key];
    else if (URL_ATTRS.has(lk) && isScriptUrl(el.attrs[key])) el.attrs[key] = "#";
  }
  for (const c of el.children) if (c.type === "element") sanitizePasteElement(c);
}

/** Script scheme in the value (`javascript:`/`vbscript:` anywhere, `data:` as scheme). */
function isScriptUrl(val: string): boolean {
  return /(javascript|vbscript)\s*:/i.test(val) || /^\s*data\s*:/i.test(val);
}

export function serializeNode(node: Node, resolveUrl?: (url: string) => string | null): string {
  if (node.type === "text") {
    return node.text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      // re-encode as the proper entity (renders identically to the source page)
      .replace(/\u00a0/g, "&nbsp;")
      // OneNote's U+FFFC is a soft line break in pasted content — emit a
      // real <br> so the break is visible both in the raw text and when the
      // viewer renders the HTML (a plain newline would collapse to a space)
      .replace(/\ufffc/g, "<br>")
      .replace(/\ufeff/g, "");
  }
  const attrs = Object.entries(node.attrs)
    .map(([k, v]) => {
      let val = v;
      if (k === "style" && node.name === "div") {
        val = stripLayoutStyle(val);
        if (!val) return ""; // layout-only style — drop the attribute entirely
      }
      // downloaded resources keep working in the raw paste: rewrite their
      // URLs to the local files (img src/fullres, object attachment data)
      if (
        resolveUrl &&
        ((node.name === "img" && (k === "src" || k === "data-fullres-src")) ||
          (node.name === "object" && k === "data"))
      ) {
        val = resolveUrl(v) ?? v;
      }
      return ` ${k}="${val.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"`;
    })
    .join("");
  if (VOID_ELEMENTS.has(node.name)) return `<${node.name}${attrs}>`;
  return `<${node.name}${attrs}>${node.children.map((c) => serializeNode(c, resolveUrl)).join("")}</${node.name}>`;
}

/** Neutralizes active content in pasted web HTML (viewers render it as HTML). */

/** Neutralizes active content in pasted web HTML (viewers render it as HTML). */
export function sanitizeWebPaste(html: string): string {
  return (
    html
      .replace(/<script[\s\S]*?<\/script\s*>/gi, "")
      .replace(/<style[\s\S]*?<\/style\s*>/gi, "")
      // event-handler attributes in any quoting style (double, single, unquoted)
      .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
      // script-scheme URLs in href/src/data/action, any quoting style
      .replace(
        /((?:href|src|data|action)\s*=\s*)("[^"]*"|'[^']*'|[^\s>]+)/gi,
        (m, pre: string, val: string) => {
          const inner = val.replace(/^['"]|['"]$/g, "");
          return isScriptUrl(inner) ? `${pre}"#"` : m;
        },
      )
  );
}

/**
 * Raw-HTML rendering of a web-pasted block, wrapped in marker comments:
 * invisible in the rendered page, and code-language detection skips the
 * region (thorough/marked scopes) so the paste is not mis-tagged as code.
 */

/**
 * A web page pasted into OneNote carries a citation `<cite>From &lt;url&gt;</cite>`
 * (gray #595959 text). Returns the cited URL when the element contains such a
 * cite, else null. Used to keep pasted web content as raw HTML (rendered by
 * the Markdown viewer with its original colors) instead of flattening it to
 * text that code detection would mis-tag.
 */
export function webPasteUrl(el: Element): string | null {
  let url: string | null = null;
  const walk = (node: Element): boolean => {
    if (node.name === "cite" && /^From\s*</.test(rawText(node).trim())) {
      const a = node.children.find(
        (c): c is Element => c.type === "element" && c.name === "a",
      );
      url = a?.attrs["href"] ?? rawText(node).replace(/^From\s*</, "").replace(/>\s*$/, "").trim();
      return true;
    }
    return node.children.some((c) => c.type === "element" && walk(c));
  };
  walk(el);
  return url;
}

/** Drops position/size declarations from a style attribute value. */
export function stripLayoutStyle(css: string): string {
  return css
    .split(";")
    .filter((decl) => {
      if (!decl.trim()) return false;
      const m = /^\s*([a-zA-Z-]+)\s*:/.exec(decl);
      return !(m && POSITION_SIZE_PROPS.has(m[1].toLowerCase()));
    })
    .map((decl) => decl.trim())
    .join(";");
}

/**
 * OneNote stores the picture's OCR text in the img alt attribute (usually
 * prefixed "Machine generated alternative text:", sometimes a bare dump).
 * It is search metadata, not a caption: multi-line or long (>100 chars)
 * alt text is treated as OCR.
 */
export function isOcrAlt(alt: string): boolean {
  const t = alt.trim();
  if (/^machine generated alternative text/i.test(t)) return true;
  return t.includes("\n") || t.length > 100;
}

/** Makes OCR text safe for a single-line HTML comment (keeps it searchable). */

/** Makes OCR text safe for a single-line HTML comment (keeps it searchable). */
export function htmlCommentText(text: string): string {
  return text
    .replace(/\r?\n/g, "\\n") // one line — a blank line would split the paragraph
    .replace(/-->/g, "- ->"); // must not terminate the comment early
}

/**
 * A web page pasted into OneNote carries a citation `<cite>From &lt;url&gt;</cite>`
 * (gray #595959 text). Returns the cited URL when the element contains such a
 * cite, else null. Used to keep pasted web content as raw HTML (rendered by
 * the Markdown viewer with its original colors) instead of flattening it to
 * text that code detection would mis-tag.
 */

export const VOID_ELEMENTS = new Set(["br", "hr", "img", "input", "meta", "link", "area", "base", "col", "embed", "source", "track", "wbr"]);

/**
 * Style properties that pin an element to a fixed spot/size on the OneNote
 * page canvas. In a raw-HTML web paste they only break the Markdown note's
 * flow (content overlapping / overflowing), so divs are serialized without
 * them; colors, fonts, borders etc. survive.
 */

/**
 * Style properties that pin an element to a fixed spot/size on the OneNote
 * page canvas. In a raw-HTML web paste they only break the Markdown note's
 * flow (content overlapping / overflowing), so divs are serialized without
 * them; colors, fonts, borders etc. survive.
 */
export const POSITION_SIZE_PROPS = new Set([
  "position", "left", "top", "right", "bottom",
  "width", "height", "min-width", "min-height", "max-width", "max-height",
]);

/** Drops position/size declarations from a style attribute value. */
