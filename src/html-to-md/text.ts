import type { Node } from "./types.ts";
/** Escapes characters that would otherwise be interpreted as Markdown. */

/**
 * Normalize a text node: whitespace runs containing a newline are inter-tag
 * noise and collapse to one space (as do runs at the node's edges); a run of
 * 2+ literal spaces between words is intentional OneNote alignment — keep it
 * visible in Markdown as &nbsp; entities, since renderers collapse plain
 * spaces.
 */
export function normalizeText(text: string): string {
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

/**
 * Escapes characters that would otherwise be interpreted as Markdown — plus
 * `<`/`>`, so literal text stays literal in renderers that allow raw HTML.
 * `\<`/`\>` are valid CommonMark escapes and render as the literal characters.
 */
export function escapeMd(text: string): string {
  return text.replace(/([\\`*_[\]<>])/g, "\\$1");
}

/** A Markdown inline link with the link text's brackets escaped. */

export function rawText(node: Node): string {
  if (node.type === "text") return node.text;
  return node.children.map(rawText).join("");
}

/**
 * Raw text of a code block: like rawText, but <br> elements become real
 * newlines so pasted code keeps one statement per line.
 */

/**
 * Raw text of a code block: like rawText, but <br> elements become real
 * newlines so pasted code keeps one statement per line.
 */
export function rawCodeText(node: Node): string {
  if (node.type === "text") return node.text;
  if (node.name === "br") return "\n";
  return node.children.map(rawCodeText).join("");
}
