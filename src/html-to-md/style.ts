import type { Element } from "./types.ts";

export function styleOf(el: Element): Style {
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

export function wrap(text: string, style: Style, highlightStyle: "mark" | "color"): string {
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

export /** Parses an inline `style` attribute into lowercase property → value. */
function cssDecls(css: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const decl of css.split(";")) {
    const m = /^\s*([a-zA-Z-]+)\s*:\s*(.*?)\s*$/.exec(decl);
    if (m) out.set(m[1].toLowerCase(), m[2]);
  }
  return out;
}

export /** First color token of a background shorthand, or the background-color value. */
function bgColorOf(decls: Map<string, string>): string {
  const direct = decls.get("background-color");
  if (direct) return direct;
  const short = decls.get("background");
  return short ? short.split(/\s+/)[0] : "";
}

export /** Non-default background color of a block element (callout/note box), or null. */
function blockBackground(el: Element): string | null {
  const bg = bgColorOf(cssDecls(el.attrs["style"] ?? ""));
  return bg && !DEFAULT_BG.test(bg) ? bg : null;
}

export /** Indent level from a block's margin-left (OneNote indent unit ≈ 36pt), capped at 4. */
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

export /** Prefixes every non-empty line with `&nbsp;` indent markers (visible indent, not a code block). */
function indentLines(text: string, level: number): string {
  if (level <= 0) return text;
  const pad = "&nbsp;&nbsp;".repeat(level);
  return text.split("\n").map((l) => (l ? pad + l : l)).join("\n");
}

export /** Wraps block content as an Obsidian callout. */
function calloutMd(inner: string): string {
  // collapse the multi-newline paragraph gaps first, so one blank line
  // between paragraphs becomes a single ">" line
  const normalized = inner.replace(/\n{3,}/g, "\n\n");
  return `> [!NOTE]\n${normalized.split("\n").map((l) => (l ? `> ${l}` : ">")).join("\n")}`;
}

export interface Style {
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

export /** Colors OneNote serializes on default ("automatic") text — not worth a span. */
const DEFAULT_COLORS = new Set(["#000", "#000000", "black", "#222222", "rgb(0,0,0)", "rgb(34,34,34)"]);
/** Background values that mean "no highlight/box". */
const DEFAULT_BG = /^(transparent|none|#fff|#ffffff|white|rgb\(255, ?255, ?255\))$/i;
/** Font families OneNote uses when the user formats text as code. */
const MONO_FONT = /consolas|courier|menlo|monaco|lucida console|dejavu sans mono|liberation mono|monospace/i;
