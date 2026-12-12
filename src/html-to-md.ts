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
  /**
   * Maps a downloadable resource URL (img `src`/`data-fullres-src`,
   * `<object data>`) to its local path for RAW HTML regions (web pastes,
   * which are serialized back to HTML verbatim). Return null to keep the
   * original URL. Normal (non-paste) images go through `imageResolver`.
   */
  resourceUrlResolver?: (url: string) => string | null;
  /**
   * How to render OneNote highlights (span background-color): "mark"
   * (default) emits `==text==`; "color" keeps the highlight color as
   * `<mark style="background-color:…">text</mark>`.
   */
  highlightStyle?: "mark" | "color";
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

/**
 * OneNote stores the picture's OCR text in the img alt attribute (usually
 * prefixed "Machine generated alternative text:", sometimes a bare dump).
 * It is search metadata, not a caption: multi-line or long (>100 chars)
 * alt text is treated as OCR.
 */
function isOcrAlt(alt: string): boolean {
  const t = alt.trim();
  if (/^machine generated alternative text/i.test(t)) return true;
  return t.includes("\n") || t.length > 100;
}

/** Makes OCR text safe for a single-line HTML comment (keeps it searchable). */
function htmlCommentText(text: string): string {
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
function webPasteUrl(el: Element): string | null {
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

const VOID_ELEMENTS = new Set(["br", "hr", "img", "input", "meta", "link", "area", "base", "col", "embed", "source", "track", "wbr"]);

/**
 * Style properties that pin an element to a fixed spot/size on the OneNote
 * page canvas. In a raw-HTML web paste they only break the Markdown note's
 * flow (content overlapping / overflowing), so divs are serialized without
 * them; colors, fonts, borders etc. survive.
 */
const POSITION_SIZE_PROPS = new Set([
  "position", "left", "top", "right", "bottom",
  "width", "height", "min-width", "min-height", "max-width", "max-height",
]);

/** Drops position/size declarations from a style attribute value. */
function stripLayoutStyle(css: string): string {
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

function serializeNode(node: Node, resolveUrl?: (url: string) => string | null): string {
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
function sanitizeWebPaste(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<style[\s\S]*?<\/style\s*>/gi, "")
    .replace(/\son\w+\s*=\s*"[^"]*"/gi, "")
    .replace(/((?:href|src)\s*=\s*")([^"]*)(")/gi, (m, pre: string, val: string, close: string) =>
      /javascript:/i.test(val) ? `${pre}#${close}` : m,
    );
}

/**
 * Raw-HTML rendering of a web-pasted block, wrapped in marker comments:
 * invisible in the rendered page, and code-language detection skips the
 * region (thorough/marked scopes) so the paste is not mis-tagged as code.
 */
function webPasteMd(el: Element, url: string, resolveUrl?: (url: string) => string | null): string {
  const raw = sanitizeWebPaste(serializeNode(el, resolveUrl));
  return `\n\n<!-- onenote-web-paste: ${htmlCommentText(url)} -->\n${raw}\n<!-- /onenote-web-paste -->\n\n`;
}

type Node = Element | Text;

const VOID = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr",
]);

const SKIP = new Set([
  "script", "style", "head", "title", "meta", "link", "noscript", "template",
  // OMML equation markup — `m:oMath` etc. parse as name "m" (the tag-name
  // regex stops at ":"); the equation itself comes through as an <img>
  // sibling, which the normal image pipeline keeps.
  "m",
]);

const HEADINGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);

const BLOCK = new Set([
  "address", "article", "aside", "blockquote", "details", "div", "dl",
  "fieldset", "figcaption", "figure", "footer", "form", "header", "li",
  "main", "nav", "ol", "p", "pre", "section", "table", "ul", "tr",
  "body", "html", "#root",
]);

/**
 * Named HTML entities (the HTML 4.01 set: Latin-1 supplement, symbols,
 * Greek and punctuation) — decoded wherever they appear, so pasted web HTML
 * and OneNote markup decode consistently.
 */
const NAMED_ENTITIES: Record<string, string> = {
  quot: '"', amp: "&", apos: "'", lt: "<", gt: ">",
  OElig: "Œ", oelig: "œ", Scaron: "Š", scaron: "š", Yuml: "Ÿ", fnof: "ƒ",
  circ: "ˆ", tilde: "˜",
  ensp: " ", emsp: " ", thinsp: " ", zwnj: "‌", zwj: "‍", lrm: "‎", rlm: "‏",
  ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", sbquo: "‚",
  ldquo: "“", rdquo: "”", bdquo: "„", dagger: "†", Dagger: "‡",
  bull: "•", hellip: "…", permil: "‰", prime: "′", Prime: "″",
  lsaquo: "‹", rsaquo: "›", oline: "‾", frasl: "⁄", euro: "€",
  trade: "™", larr: "←", uarr: "↑", rarr: "→", darr: "↓", harr: "↔",
  crarr: "↵", lArr: "⇐", uArr: "⇑", rArr: "⇒", dArr: "⇓", hArr: "⇔",
  forall: "∀", part: "∂", exist: "∃", empty: "∅", nabla: "∇", isin: "∈",
  notin: "∉", ni: "∋", prod: "∏", sum: "∑", minus: "−", lowast: "∗",
  radic: "√", prop: "∝", infin: "∞", ang: "∠", and: "∧", or: "∨",
  cap: "∩", cup: "∪", int: "∫", there4: "∴", sim: "∼", cong: "≅",
  asymp: "≈", ne: "≠", equiv: "≡", le: "≤", ge: "≥", sub: "⊂", sup: "⊃",
  nsub: "⊄", sube: "⊆", supe: "⊇", oplus: "⊕", otimes: "⊗", perp: "⊥",
  sdot: "⋅", lceil: "⌈", rceil: "⌉", lfloor: "⌊", rfloor: "⌋",
  lang: "⟨", rang: "⟩", loz: "◊", spades: "♠", clubs: "♣", hearts: "♥", diams: "♦",
  nbsp: "\u00a0", iexcl: "¡", cent: "¢", pound: "£", curren: "¤", yen: "¥",
  brvbar: "¦", sect: "§", uml: "¨", copy: "©", ordf: "ª", laquo: "«",
  not: "¬", shy: "\u00ad", reg: "®", macr: "¯", deg: "°", plusmn: "±",
  sup2: "²", sup3: "³", acute: "´", micro: "µ", para: "¶", middot: "·",
  cedil: "¸", sup1: "¹", ordm: "º", raquo: "»", frac14: "¼", frac12: "½",
  frac34: "¾", iquest: "¿",
  Agrave: "À", Aacute: "Á", Acirc: "Â", Atilde: "Ã", Auml: "Ä", Aring: "Å",
  AElig: "Æ", Ccedil: "Ç", Egrave: "È", Eacute: "É", Ecirc: "Ê", Euml: "Ë",
  Igrave: "Ì", Iacute: "Í", Icirc: "Î", Iuml: "Ï", ETH: "Ð", Ntilde: "Ñ",
  Ograve: "Ò", Oacute: "Ó", Ocirc: "Ô", Otilde: "Õ", Ouml: "Ö", times: "×",
  Oslash: "Ø", Ugrave: "Ù", Uacute: "Ú", Ucirc: "Û", Uuml: "Ü", Yacute: "Ý",
  THORN: "Þ", szlig: "ß", agrave: "à", aacute: "á", acirc: "â", atilde: "ã",
  auml: "ä", aring: "å", aelig: "æ", ccedil: "ç", egrave: "è", eacute: "é",
  ecirc: "ê", euml: "ë", igrave: "ì", iacute: "í", icirc: "î", iuml: "ï",
  eth: "ð", ntilde: "ñ", ograve: "ò", oacute: "ó", ocirc: "ô", otilde: "õ",
  ouml: "ö", divide: "÷", oslash: "ø", ugrave: "ù", uacute: "ú", ucirc: "û",
  uuml: "ü", yacute: "ý", thorn: "þ", yuml: "ÿ",
};

/**
 * Percent-encodes a relative path for use as a Markdown link target
 * (`_images/My note (1).png` → `_images/My%20note%20%281%29.png`),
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
      // namespaced tags (m:oMath, svg:rect, …) open as their prefix ("m")
      // because the name regex stops at ":" — strip the suffix here too so
      // the closing tag matches the open element
      const name = tag.slice(1).trim().toLowerCase().split(":")[0];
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

/** A Markdown inline link with the link text's brackets escaped. */
export function mdLink(text: string, href: string): string {
  return `[${text.replace(/\[/g, "\\[").replace(/\]/g, "\\]")}](${href})`;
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
    // with ￼ glyphs (case_7).
    .replace(/\uFFFC/g, "\n")
    .replace(/\u00A0/g, "&nbsp;") // OneNote encodes indent/blank lines as &#160;
    .replace(/(?<=\S) {2,}(?=\S)/g, (m) => "&nbsp;".repeat(m.length));
}

interface Style {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  /** Non-default background color (OneNote highlight), or null. */
  highlight: string | null;
  /** Explicit non-default text color → `<span style="color:…">` passthrough. */
  color: string | null;
  sub: boolean;
  sup: boolean;
  /** Monospace font (OneNote's code signal) → inline backticks / code block. */
  mono: boolean;
}

/** Parses an inline `style` attribute into lowercase property → value. */
function cssDecls(css: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const decl of css.split(";")) {
    const m = /^\s*([a-zA-Z-]+)\s*:\s*(.*?)\s*$/.exec(decl);
    if (m) out.set(m[1].toLowerCase(), m[2]);
  }
  return out;
}

/** Colors OneNote serializes on default ("automatic") text — not worth a span. */
const DEFAULT_COLORS = new Set(["#000", "#000000", "black", "#222222", "rgb(0,0,0)", "rgb(34,34,34)"]);
/** Background values that mean "no highlight/box". */
const DEFAULT_BG = /^(transparent|none|#fff|#ffffff|white|rgb\(255, ?255, ?255\))$/i;
/** Font families OneNote uses when the user formats text as code. */
const MONO_FONT = /consolas|courier|menlo|monaco|lucida console|dejavu sans mono|liberation mono|monospace/i;

/** First color token of a background shorthand, or the background-color value. */
function bgColorOf(decls: Map<string, string>): string {
  const direct = decls.get("background-color");
  if (direct) return direct;
  const short = decls.get("background");
  return short ? short.split(/\s+/)[0] : "";
}

function styleOf(el: Element): Style {
  const style: Style = {
    bold: false, italic: false, underline: false, strike: false,
    highlight: null, color: null, sub: false, sup: false, mono: false,
  };
  if (el.name === "b" || el.name === "strong") style.bold = true;
  if (el.name === "i" || el.name === "em") style.italic = true;
  if (el.name === "u" || el.name === "ins") style.underline = true;
  if (el.name === "s" || el.name === "strike" || el.name === "del") style.strike = true;
  if (el.name === "sub") style.sub = true;
  if (el.name === "sup") style.sup = true;
  if (el.name === "code" || el.name === "tt" || el.name === "pre" || el.name === "kbd" || el.name === "samp")
    style.mono = true;
  const decls = cssDecls(el.attrs["style"] ?? "");
  if (MONO_FONT.test(decls.get("font-family") ?? "")) style.mono = true;
  if (/^(bold|[7-9]00)$/i.test(decls.get("font-weight") ?? "")) style.bold = true;
  if (/^italic$/i.test(decls.get("font-style") ?? "")) style.italic = true;
  const deco = decls.get("text-decoration") ?? decls.get("text-decoration-line") ?? "";
  if (/underline/.test(deco)) style.underline = true;
  if (/line-through/.test(deco)) style.strike = true;
  const bg = bgColorOf(decls);
  if (bg && !DEFAULT_BG.test(bg)) style.highlight = bg;
  const color = decls.get("color");
  if (color && !DEFAULT_COLORS.has(color.toLowerCase().replace(/\s+/g, ""))) style.color = color;
  const va = (decls.get("vertical-align") ?? "").toLowerCase();
  if (va === "super") style.sup = true;
  if (va === "sub") style.sub = true;
  return style;
}

function wrap(text: string, style: Style, highlightStyle: "mark" | "color"): string {
  if (!text.trim()) return text;
  // Monospace span = code: inline backticks (one per line, so a multi-line
  // mono run inside a mixed block stays inline-safe). A fully-mono block is
  // caught earlier by isMonoBlock and rendered as a fenced block.
  if (style.mono) {
    return text
      .split("\n")
      // inside a code span backslash escapes are literal — undo the
      // Markdown escaping applied by normalizeText
      .map((l) => l.replace(/\\([\\`*_[\]])/g, "$1"))
      .map((l) => (l.trim() ? (l.includes("`") ? `\`\`${l}\`\`` : `\`${l}\``) : l))
      .join("\n");
  }
  if (style.strike) text = `~~${text}~~`;
  if (style.sub) text = `<sub>${text}</sub>`;
  if (style.sup) text = `<sup>${text}</sup>`;
  if (style.bold) text = `**${text}**`;
  if (style.italic) text = `*${text}*`;
  if (style.underline) text = `<u>${text}</u>`;
  if (style.highlight) {
    text =
      highlightStyle === "color"
        ? `<mark style="background-color:${style.highlight}">${text}</mark>`
        : `==${text}==`;
  }
  if (style.color) text = `<span style="color:${style.color}">${text}</span>`;
  return text;
}

/** Non-default background color of a block element (callout/note box), or null. */
function blockBackground(el: Element): string | null {
  const bg = bgColorOf(cssDecls(el.attrs["style"] ?? ""));
  return bg && !DEFAULT_BG.test(bg) ? bg : null;
}

/** Indent level from a block's margin-left (OneNote indent unit ≈ 36pt), capped at 4. */
function indentLevel(el: Element): number {
  const ml = (cssDecls(el.attrs["style"] ?? "").get("margin-left") ?? "").trim();
  const m = /^([\d.]+)\s*(pt|px|in|cm)?$/i.exec(ml);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  const unit = (m[2] ?? "pt").toLowerCase();
  const pt = unit === "px" ? n * 0.75 : unit === "in" ? n * 72 : unit === "cm" ? n * 28.35 : n;
  if (pt <= 0) return 0;
  return Math.min(4, Math.max(1, Math.round(pt / 36)));
}

/** Prefixes every non-empty line with `&nbsp;` indent markers (visible indent, not a code block). */
function indentLines(text: string, level: number): string {
  if (level <= 0) return text;
  const pad = "&nbsp;&nbsp;".repeat(level);
  return text.split("\n").map((l) => (l ? pad + l : l)).join("\n");
}

/** Wraps block content as an Obsidian callout. */
function calloutMd(inner: string): string {
  // collapse the multi-newline paragraph gaps first, so one blank line
  // between paragraphs becomes a single ">" line
  const normalized = inner.replace(/\n{3,}/g, "\n\n");
  return `> [!NOTE]\n${normalized.split("\n").map((l) => (l ? `> ${l}` : ">")).join("\n")}`;
}

/**
 * OneNote web-archive (.mht) exports express list items as paragraphs with a
 * negative text-indent (hanging indent) instead of <li> — the bullet is an
 * <img alt="To Do"> checkbox. Returns the item's nesting level (from
 * margin-left) when the block is such a hanging-indent paragraph, else null.
 */
function hangingIndentLevel(el: Element): number | null {
  if (el.name !== "p" && el.name !== "div") return null;
  const ti = (cssDecls(el.attrs["style"] ?? "").get("text-indent") ?? "").trim();
  if (!/^-/.test(ti)) return null;
  return indentLevel(el);
}

/** True when the block's first content is a To-Do checkbox image. */
function leadingToDoImg(children: Node[]): { completed: boolean } | null {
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
function renderHangingItem(el: Element, opts: MdOptions): string {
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
function trackHangingSibling(child: Node, r: string, state: { last: number }): string {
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

function renderChildren(children: Node[], opts: MdOptions): string {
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

function rawText(node: Node): string {
  if (node.type === "text") return node.text;
  return node.children.map(rawText).join("");
}

/**
 * Raw text of a code block: like rawText, but <br> elements become real
 * newlines so pasted code keeps one statement per line.
 */
function rawCodeText(node: Node): string {
  if (node.type === "text") return node.text;
  if (node.name === "br") return "\n";
  return node.children.map(rawCodeText).join("");
}

/**
 * True when every piece of visible text in a block sits in a monospace
 * context (Consolas-style font, <code>/<tt>/…) — i.e. the user pasted code
 * into OneNote. Bare text directly under the block disqualifies it (OneNote
 * always wraps pasted code in styled spans).
 */
function isMonoBlock(el: Element): boolean {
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
function monoBlockMd(el: Element): string {
  const code = rawCodeText(el).replace(/\n+$/, "");
  return `\n\n\`\`\`\n${code}\n\`\`\`\n\n`;
}

function renderList(el: Element, opts: MdOptions): string {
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
 * True for OneNote layout tables: borderless AND containing at least one 1pt
 * spacer gutter cell (`font-size:1pt`, `width:1px`). Data tables — even
 * borderless web tables — do not have 1pt spacer cells, so they keep rendering
 * as pipe tables.
 */
function isLayoutTable(el: Element): boolean {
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
function renderLayoutTable(el: Element, opts: MdOptions): string {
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
    case "a": {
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
    case "object": {
      // File attachment placeholder: <object data-attachment="f.txt" data=".../$value">
      const href = el.attrs["data"] ?? "";
      const name = el.attrs["data-attachment"] ?? "";
      if (!href) return name ? escapeMd(name) : "";
      const label = name || href;
      const resolved = opts.linkResolver?.(href, label);
      if (resolved) return resolved;
      return mdLink(label, href);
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
      // OneNote wraps page content in invisible layout tables (border=0,
      // 1pt spacer gutter cells, one big rowspan cell with the content) —
      // seen in .mht web-archive exports. Unwrap those to normal flow;
      // real data tables (border=1 / border-color set) render as pipe tables.
      if (isLayoutTable(el)) return renderLayoutTable(el, opts);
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
  if (BLOCK.has(el.name)) {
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
  // Inline element (span, font, small, ...) — honor inline styles.
  const inner = renderChildren(el.children, opts);
  return wrap(inner, styleOf(el), opts.highlightStyle ?? "mark");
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
 * Render a block's children. In OneNote, plain paragraphs that follow a list
 * inside the same positioned block are visually continuation text of that
 * list (Graph's HTML flattens them out of the <li>s) — render them as
 * indented lines right after the list instead of top-level paragraphs.
 */
/**
 * Renders children, merging a maximal run of adjacent monospace blocks
 * (OneNote marks code line by line — each line its own Consolas <p>) into
 * ONE fenced block, so a marked multi-line snippet stays one code block.
 */
function renderChildrenMergingMonoRuns(children: Node[], opts: MdOptions): string {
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

function renderContainerChildren(el: Element, opts: MdOptions): string {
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

function cleanup(md: string): string {
  // Stash raw web-paste HTML regions: the tab-indented-line rule below would
  // otherwise rewrite their &nbsp; entities to plain spaces (paste lines are
  // tab-indented between tags), and the raw HTML must survive verbatim.
  const stash: string[] = [];
  md = md.replace(
    /<!-- onenote-web-paste:[^\n]*-->[\s\S]*?<!-- \/onenote-web-paste -->/g,
    (m) => `\u0000PASTE${stash.push(m) - 1}\u0000`,
  );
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
  // column of movie titles, or two Enter-adjacent lines) and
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
    if (core.includes("\u0000PASTE")) return null; // stashed raw web-paste region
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
  return out
    .join("\n\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/\u0000PASTE(\d+)\u0000/g, (_, i) => stash[+i]);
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
        // Any href the attachment resolver downloaded (Graph resource URL or,
        // in offline convert, a web object) is hoisted — not just RESOURCE_URL.
        const local = opts.attachmentResolver!(href, text);
        if (local) {
          if (!seen.has(href)) {
            seen.add(href);
            hoisted.push({ text, path: local });
          }
          const label = text.replace(/\[/g, "\\[").replace(/\]/g, "\\]");
          return `[${label}](#attachments)`;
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

/**
 * Note tags OneNote marks on elements via `data-tag` (checkboxes
 * `to-do`/`to-do:completed` are list markers, not tags — excluded), in
 * document order, deduped.
 */
export function extractTags(html: string): string[] {
  const root = parseHtml(html);
  const tags: string[] = [];
  const seen = new Set<string>();
  const walk = (node: Element) => {
    for (const child of node.children) {
      if (child.type !== "element") continue;
      const tag = child.attrs["data-tag"];
      if (tag && !/^to-do(:completed)?$/i.test(tag) && !seen.has(tag)) {
        seen.add(tag);
        tags.push(tag);
      }
      walk(child);
    }
  };
  walk(root);
  return tags;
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
 * ordinary web links are not attachments. With `webObjects`, an
 * `<object data-attachment>` whose `data` is any http(s) URL also counts
 * (offline convert, where attachments may point at the web).
 */
export function extractAttachmentLinks(
  html: string,
  opts?: { webObjects?: boolean; mhtAttachments?: boolean },
): AttachmentLink[] {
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
        const isAttachment =
          RESOURCE_URL.test(href) ||
          (opts?.webObjects === true && /^https?:\/\//i.test(href)) ||
          (opts?.mhtAttachments === true && href.startsWith("mhtatt:"));
        if (href && isAttachment && !seen.has(href)) {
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
