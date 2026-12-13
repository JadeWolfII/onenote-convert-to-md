import type { Element, MdOptions, Node } from "./types.ts";
import { parseHtml } from "./parser.ts";
import { rawText } from "./text.ts";
import { renderChildren, ATTACHMENT_LINK_ONLY } from "./render.ts";
import { cleanup } from "./cleanup.ts";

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

export interface AttachmentLink {
  href: string;
  /** Link text — for OneNote file attachments this is the file name. */
  text: string;
}

/**
 * Graph resource URL, e.g. .../onenote/resources/{id}/content (images) or
 * .../onenote/resources/{id}/$value (file attachments in <object data=...>).
 */

/**
 * Graph resource URL, e.g. .../onenote/resources/{id}/content (images) or
 * .../onenote/resources/{id}/$value (file attachments in <object data=...>).
 */
export const RESOURCE_URL = /\/resources\/[^/?#]+\/(?:\$value|content)(?:[/?#]|$)/i;

/**
 * Unique downloadable attachment links in the HTML, in document order.
 * OneNote renders file attachments as
 * `<object data-attachment="file.txt" data=".../resources/{id}/$value">`
 * and sometimes as `<a href=".../resources/{id}/content">file.txt</a>`;
 * ordinary web links are not attachments. With `webObjects`, an
 * `<object data-attachment>` whose `data` is any http(s) URL also counts
 * (offline convert, where attachments may point at the web).
 */
