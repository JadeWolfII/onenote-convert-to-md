// Hand-rolled YAML frontmatter emitter + a minimal reader (no yaml dep).
// We only write flat `key: value` frontmatter; the reader keeps raw scalar
// values so re-emitting them stays valid YAML.

import type { PageMeta } from "./model.ts";

/** Quotes a string as a YAML double-quoted scalar (newlines folded to spaces). */
export function yamlQuote(value: string): string {
  return `"${value.replace(/[\r\n]+/g, " ").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * Builds a page's frontmatter block. `imported` holds properties read from an
 * existing output file (re-export): they are kept, except the keys this
 * exporter manages (title/created/modified/tags), which are recomputed.
 */
export function frontmatterBlock(
  page: PageMeta,
  tags: string[],
  imported?: Map<string, string>,
): string {
  const managed = new Map<string, string>();
  managed.set("title", yamlQuote(page.title?.trim() || "Untitled"));
  if (page.createdDateTime) managed.set("created", yamlQuote(page.createdDateTime));
  if (page.lastModifiedDateTime) managed.set("modified", yamlQuote(page.lastModifiedDateTime));
  if (tags.length > 0) managed.set("tags", `[${tags.map(yamlQuote).join(", ")}]`);
  const lines = ["---"];
  for (const [key, value] of managed) lines.push(`${key}: ${value}`);
  for (const [key, value] of imported ?? []) {
    if (!managed.has(key)) lines.push(`${key}: ${value}`);
  }
  lines.push("---");
  return lines.join("\n");
}

/**
 * Parses the leading `---` frontmatter block of a Markdown file into ordered
 * raw `key: value` pairs (values kept as-is, e.g. `"Work"` or `["a", "b"]`).
 * Returns an empty map when there is no frontmatter.
 */
export function parseFrontmatter(md: string): Map<string, string> {
  const out = new Map<string, string>();
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(md);
  if (!m) return out;
  for (const line of m[1].split(/\r?\n/)) {
    const km = /^([A-Za-z0-9_-]+):(?:\s+(.*))?$/.exec(line);
    if (km) out.set(km[1], km[2] ?? "");
  }
  return out;
}
