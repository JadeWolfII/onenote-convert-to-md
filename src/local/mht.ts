// Local .mht/.mhtml importer: converts OneNote "Save As → Web archive"
// files to Markdown without any Graph sign-in.
//
//   onenote-convert-to-md local <file.mht|dir> [--out <dir>]
//
// A .mht is a multipart/related MIME container: one text/html part (the whole
// notebook/section as a single OneNote-flavored HTML document) plus the
// embedded resources (images etc.) as binary parts referenced from the HTML by
// relative paths that match the parts' Content-Location. Pages inside the HTML
// are delimited by the page-title paragraph (Calibri Light 20pt <p>); each
// page is converted with the same pipeline as `convert` (local-convert.ts)
// and written as <page>.md next to a shared _images/ _attachments/ folder.

import fs from "node:fs/promises";
import path from "node:path";
import { decodeEntities } from "../html-to-md.ts";
import { convertSourceHtml } from "../local-convert.ts";
import { resolveConflict, type ConflictPolicy } from "../resources.ts";
import { sanitizeFilename, uniqueName } from "../sanitize.ts";
import { assertPublicHttpUrl } from "../resource-url.ts";

export interface MhtPart {
  contentType: string;
  /** Content-Location header value (may be absent). */
  location: string | null;
  data: Buffer;
}

export interface MhtDocument {
  /** The decoded text/html part. */
  html: string;
  parts: MhtPart[];
}

export interface LocalMhtOptions {
  /** Output directory — the .mht becomes <outDir>/<mhtBase>/… */
  outDir: string;
  /** Page title used when the HTML has no title paragraphs (single-page .mht). */
  defaultTitle: string;
  frontmatter?: boolean;
  highlightStyle?: "mark" | "color";
  codeLanguageDetection?: "thorough" | "marked" | "aggressive" | "off";
  codeLanguageConfidence?: number;
  codeLanguageExclude?: string[];
  sqlDialects?: boolean;
  onConflict?: ConflictPolicy;
  /** Download embedded parts into _images/_attachments (default true). */
  downloadResources?: boolean;
  log?: (message: string) => void;
}

export interface LocalMhtResult {
  dir: string;
  pages: number;
  images: number;
  attachments: number;
  skipped: number;
}

/** One page of a multi-page .mht: the title text and the page's HTML chunk. */
export interface MhtPage {
  title: string;
  html: string;
}

/**
 * Parses a multipart/related .mht buffer. Throws a clear error when the file
 * is not a multipart MIME document.
 */
export function parseMht(buf: Buffer): MhtDocument {
  // latin1 keeps a 1:1 byte↔char mapping so offsets stay valid for slicing.
  const raw = buf.toString("latin1");
  const headEnd = raw.search(/\r?\n\r?\n/);
  if (headEnd === -1) throw new Error("not a MIME document (no header block)");
  const topHeaders = parseHeaderBlock(raw.slice(0, headEnd));
  const contentType = topHeaders.get("content-type") ?? "";
  const bm = /boundary\s*=\s*"?([^";]+)"?/i.exec(contentType);
  if (!/multipart\//i.test(contentType) || !bm) {
    throw new Error(`not a multipart .mht file (Content-Type: ${contentType || "missing"})`);
  }
  const boundary = bm[1];
  const delim = `--${boundary}`;
  const parts: MhtPart[] = [];
  let pos = raw.indexOf(delim, headEnd);
  while (pos !== -1) {
    let cursor = pos + delim.length;
    if (raw.startsWith("--", cursor)) break; // closing delimiter
    // skip the CRLF after the delimiter line
    if (raw.startsWith("\r\n", cursor)) cursor += 2;
    else if (raw.startsWith("\n", cursor)) cursor += 1;
    const next = raw.indexOf(`\r\n${delim}`, cursor);
    const nextLf = raw.indexOf(`\n${delim}`, cursor);
    let bodyEnd: number;
    if (next === -1) bodyEnd = nextLf === -1 ? raw.length : nextLf;
    else if (nextLf === -1) bodyEnd = next;
    else bodyEnd = Math.min(next, nextLf);
    const partRaw = raw.slice(cursor, bodyEnd);
    const partHeadEnd = partRaw.search(/\r?\n\r?\n/);
    let headers: Map<string, string>;
    let body: string;
    if (partHeadEnd === -1) {
      headers = new Map();
      body = partRaw;
    } else {
      headers = parseHeaderBlock(partRaw.slice(0, partHeadEnd));
      body = partRaw.slice(partHeadEnd).replace(/^(?:\r?\n)+/, "");
    }
    const ct = (headers.get("content-type") ?? "application/octet-stream").split(";")[0].trim().toLowerCase();
    const loc = headers.get("content-location") ?? null;
    const cte = headers.get("content-transfer-encoding") ?? "7bit";
    parts.push({ contentType: ct, location: loc, data: decodePartBody(body, cte) });
    pos = raw.indexOf(delim, bodyEnd + 1);
  }
  const htmlPart = parts.find((p) => p.contentType === "text/html");
  if (!htmlPart) throw new Error("no text/html part in the .mht file");
  return { html: htmlPart.data.toString("utf8"), parts };
}

/**
 * Splits the single-document .mht HTML into pages. OneNote delimits pages by
 * the page-title paragraph — a <p> styled Calibri Light 20pt. Each chunk runs
 * from one title <p> to the next; the title <p> itself is removed from the
 * chunk (the converter re-adds it as the H1). A document without any title
 * paragraph is treated as a single page (caller supplies the title).
 */
export function splitMhtPages(html: string): MhtPage[] {
  const titleStarts: number[] = [];
  const pTag = /<p\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = pTag.exec(html)) !== null) {
    const tag = m[0].toLowerCase();
    if (TITLE_STYLE_HINTS.every((hint) => tag.includes(hint))) titleStarts.push(m.index);
  }
  if (titleStarts.length === 0) return [];
  const pages: MhtPage[] = [];
  for (let i = 0; i < titleStarts.length; i++) {
    const start = titleStarts[i];
    const end = i + 1 < titleStarts.length ? titleStarts[i + 1] : html.length;
    let chunk = html.slice(start, end);
    // extract and remove the title <p>…</p> (first tag in the chunk)
    const openEnd = chunk.indexOf(">") + 1;
    const closeIdx = chunk.indexOf("</p>", openEnd);
    const titleHtml = closeIdx === -1 ? chunk.slice(openEnd) : chunk.slice(openEnd, closeIdx);
    const title = decodeEntities(titleHtml.replace(/<[^>]+>/g, " "))
      .replace(/\s+/g, " ")
      .trim();
    chunk = closeIdx === -1 ? "" : chunk.slice(closeIdx + 4);
    pages.push({ title: title || "Untitled", html: chunk });
  }
  return pages;
}

/**
 * .mht pages carry the creation date as one or two gray 10 pt paragraphs
 * right after the title ("čtvrtek 27. května 2021" + "7:13"). Extracts the
 * timestamp (for the YAML frontmatter) and removes those paragraphs from the
 * chunk. Returns the unchanged html when no such paragraphs are found.
 */
export function extractMhtCreated(html: string): { created: string | null; html: string } {
  const re = /<p\b[^>]*>([^<]*)<\/p>/gi;
  const hits: { full: string; text: string }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const tag = m[0].slice(0, m[0].indexOf(">") + 1).toLowerCase();
    // OneNote date/time lines: 10 pt gray text
    if (!/font-size:\s*10(?:\.0+)?pt/.test(tag) || !/color:\s*#767676/.test(tag)) continue;
    hits.push({ full: m[0], text: m[1] });
    if (hits.length === 2) break;
  }
  if (hits.length === 0) return { created: null, html };
  const created = parseMhtDate(hits[0].text, hits[1]?.text ?? null);
  if (!created) return { created: null, html };
  let out = html;
  for (const h of hits) out = out.replace(h.full, "");
  return { created, html: out };
}

/**
 * Resolves an img/attachment src from the page HTML to a MIME part. Relative
 * refs (knowledgebase_files/image001.png) match a part whose Content-Location
 * path ends with the same suffix; absolute file:///… locations match directly.
 */
export function resolveMhtPart(parts: MhtPart[], ref: string): MhtPart | null {
  const clean = ref.split(/[?#]/)[0];
  for (const p of parts) {
    if (p.location && p.location === ref) return p;
  }
  let suffix = clean;
  try {
    suffix = decodeURIComponent(new URL(clean).pathname);
  } catch {
    /* relative ref — keep as-is */
  }
  suffix = suffix.replace(/^\/+/, "");
  for (const p of parts) {
    if (!p.location) continue;
    let locPath = p.location;
    try {
      locPath = decodeURIComponent(new URL(p.location).pathname);
    } catch {
      /* not a URL */
    }
    const norm = locPath.replace(/^\/+/, "");
    if (norm === suffix || norm.endsWith("/" + suffix)) return p;
  }
  return null;
}

/**
 * Converts one .mht file into <outDir>/<mhtBase>/<page>.md plus
 * _images/ _attachments/. Embedded parts are served to the resource downloader
 * from the MIME container; plain internet http(s) refs are fetched directly.
 */
export async function convertMhtFile(
  mhtFile: string,
  opts: LocalMhtOptions,
): Promise<LocalMhtResult> {
  const log = opts.log ?? (() => {});
  const onConflict = opts.onConflict ?? "skip";
  const sourceMtime = (await fs.stat(mhtFile)).mtimeMs;
  const base = path.basename(mhtFile, path.extname(mhtFile));
  const doc = parseMht(await fs.readFile(mhtFile));
  const pages = splitMhtPages(doc.html);
  const pageList =
    pages.length > 0
      ? pages
      : [{ title: opts.defaultTitle || base, html: isBlankHtml(doc.html) ? "" : doc.html }];
  const dir = path.join(opts.outDir, sanitizeFilename(base));
  await fs.mkdir(dir, { recursive: true });

  const fetchResource = async (
    url: string,
  ): Promise<{ data: Buffer; contentType: string | null }> => {
    // `<<file>>` attachment placeholder: resolve the binary part by name
    if (url.startsWith("mhtatt:")) {
      const name = decodeURIComponent(url.slice("mhtatt:".length));
      const part = doc.parts.find((p) => {
        if (!p.location) return false;
        try {
          return decodeURIComponent(new URL(p.location).pathname).endsWith("/" + name);
        } catch {
          return p.location.endsWith("/" + name);
        }
      });
      if (part) return { data: part.data, contentType: part.contentType };
      throw new Error(`attachment binary not embedded in the .mht: ${name}`);
    }
    const part = resolveMhtPart(doc.parts, url);
    if (part) return { data: part.data, contentType: part.contentType };
    if (/^https?:\/\//i.test(url)) {
      assertPublicHttpUrl(url); // URLs come from the .mht: public hosts only
      const res = await fetch(url);
      if (!res.ok) throw new Error(`download failed: ${res.status} ${res.statusText}`);
      return { data: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get("content-type") };
    }
    throw new Error(`not embedded in the .mht: ${url}`);
  };

  const usedNames = new Set<string>();
  let images = 0;
  let attachments = 0;
  let skipped = 0;
  for (const page of pageList) {
    const pageBase = uniqueName(usedNames, sanitizeFilename(page.title) || "Untitled");
    const mdFile = resolveConflict(path.join(dir, `${pageBase}.md`), onConflict, sourceMtime);
    if (mdFile === null) {
      skipped++;
      log(`skip: ${page.title} (exists)`);
      continue;
    }
    const { created, html: pageHtml } = extractMhtCreated(rewriteMhtAttachmentPlaceholders(page.html));
    const md = await convertSourceHtml(pageHtml, {
      title: page.title,
      created: created ?? undefined,
      pageDir: dir,
      pageBase,
      fetchResource,
      downloadResources: opts.downloadResources ?? true,
      mhtAttachments: true,
      attachmentRefsOnFailure: true,
      onConflict,
      frontmatter: opts.frontmatter,
      highlightStyle: opts.highlightStyle,
      codeLanguageDetection: opts.codeLanguageDetection,
      codeLanguageConfidence: opts.codeLanguageConfidence,
      codeLanguageExclude: opts.codeLanguageExclude,
      sqlDialects: opts.sqlDialects,
      log,
    });
    // count resources written for this page (image/attachment totals come
    // from the shared dir state via the returned maps — recompute cheaply)
    await fs.writeFile(mdFile, md + "\n", "utf8");
    log(`converted: ${page.title} → ${path.relative(opts.outDir, mdFile)}`);
  }
  // Totals: count files the pages actually reference (downloader wrote them).
  for (const sub of ["_images", "_attachments"] as const) {
    try {
      const files = await fs.readdir(path.join(dir, sub));
      if (sub === "_images") images += files.length;
      else attachments += files.length;
    } catch {
      /* dir not created — nothing downloaded */
    }
  }
  return { dir, pages: pageList.length - skipped, images, attachments, skipped };
}

/**
 * Collects .mht/.mhtml files from a path: the file itself, or every supported
 * file in the directory tree. Anything else (e.g. .one/.onetoc2) is rejected
 * with a clear error — see knowledge/reference/local-onenote-formats.md.
 */
export async function collectMhtFiles(target: string): Promise<string[]> {
  const stat = await fs.stat(target).catch(() => null);
  if (!stat) throw new Error(`path not found: ${target}`);
  if (stat.isFile()) {
    const ext = path.extname(target).toLowerCase();
    if (!MHT_EXTS.has(ext)) {
      throw new Error(
        `unsupported file type "${ext || "(none)"}": expected ${[...MHT_EXTS].join(", ")} ` +
          "(`.one` section files are handled by the `.one` collector)",
      );
    }
    return [target];
  }
  const found: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (MHT_EXTS.has(path.extname(entry.name).toLowerCase())) found.push(full);
    }
  };
  await walk(target);
  found.sort();
  return found;
}

function parseHeaderBlock(block: string): Map<string, string> {
  const headers = new Map<string, string>();
  let lastKey: string | null = null;
  for (const line of block.split(/\r?\n/)) {
    if (/^\s/.test(line) && lastKey) {
      // folded header line
      headers.set(lastKey, headers.get(lastKey)! + " " + line.trim());
      continue;
    }
    const m = /^([^:]+):\s?(.*)$/.exec(line);
    if (m) {
      lastKey = m[1].toLowerCase();
      headers.set(lastKey, m[2]);
    }
  }
  return headers;
}

function decodePartBody(body: string, encoding: string): Buffer {
  const enc = encoding.toLowerCase();
  if (enc === "quoted-printable") return decodeQuotedPrintable(body);
  if (enc === "base64") return Buffer.from(body.replace(/\s+/g, ""), "base64");
  // 7bit / 8bit / binary / unknown: bytes are already latin1-exact
  return Buffer.from(body, "latin1");
}

/** Decodes a quoted-printable body (latin1 string) to bytes. */
function decodeQuotedPrintable(body: string): Buffer {
  // soft line breaks first, then =XX hex escapes
  const joined = body.replace(/=\r?\n/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < joined.length; i++) {
    const ch = joined[i];
    if (ch === "=" && i + 2 < joined.length + 1 && /^[0-9A-Fa-f]{2}$/.test(joined.slice(i + 1, i + 3))) {
      bytes.push(parseInt(joined.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(ch.charCodeAt(0) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

/** True when an HTML chunk carries no visible text (only wrapper tags). */
function isBlankHtml(html: string): boolean {
  return decodeEntities(html.replace(/<[^>]+>/g, "")).trim() === "";
}

/**
 * Parses a OneNote .mht date line ("čtvrtek 27. května 2021" / "May 27, 2021" /
 * "27. 5. 2021" / ISO) plus a "7:13" time line into an ISO-ish local timestamp.
 */
function parseMhtDate(dateText: string, timeText: string | null): string | null {
  const d = decodeEntities(dateText).trim().replace(/\s+/g, " ");
  const t = timeText ? decodeEntities(timeText).trim() : "";
  const time = /^(\d{1,2}):(\d{2})/.exec(t);
  const hhmm = time ? `${time[1].padStart(2, "0")}:${time[2]}` : "00:00";
  let m: RegExpExecArray | null;
  // Czech: "čtvrtek 27. května 2021" or "27. 5. 2021"
  if ((m = /^\S*\s*(\d{1,2})\.\s*([a-záčďéěíňóřšťúůýž]+)\s+(\d{4})$/i.exec(d))) {
    const month = CZ_MONTHS[m[2].toLowerCase()];
    if (month) return `${m[3]}-${month}-${m[1].padStart(2, "0")}T${hhmm}`;
  }
  if ((m = /^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})$/.exec(d))) {
    return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}T${hhmm}`;
  }
  // English: "May 27, 2021" / "Friday, January 24, 2020" / "27 May 2021"
  if ((m = /^(?:[a-z]+,?\s+)?([a-z]+)\s+(\d{1,2}),?\s+(\d{4})$/i.exec(d))) {
    const month = EN_MONTHS[m[1].toLowerCase()];
    if (month) return `${m[3]}-${month}-${m[2].padStart(2, "0")}T${hhmm}`;
  }
  if ((m = /^(?:[a-z]+,?\s+)?(\d{1,2})\s+([a-z]+)\s+(\d{4})$/i.exec(d))) {
    const month = EN_MONTHS[m[2].toLowerCase()];
    if (month) return `${m[3]}-${month}-${m[1].padStart(2, "0")}T${hhmm}`;
  }
  // ISO: 2021-05-27
  if ((m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d))) {
    return `${m[1]}-${m[2]}-${m[3]}T${hhmm}`;
  }
  return null;
}

/**
 * OneNote web archives mark file attachments as literal `<<name.ext>>` text
 * (the binary is a MIME part only when OneNote embedded it). Rewrite those
 * placeholders to `<object data-attachment>` so the standard attachment
 * pipeline (download to _attachments/ + hoisted "## Attachments" section)
 * picks them up exactly like the Graph export's `<object data-attachment>`.
 */
function rewriteMhtAttachmentPlaceholders(html: string): string {
  return html.replace(
    /&lt;&lt;([^<&]+?)&gt;&gt;/g,
    (_m, name: string) =>
      `<object data-attachment="${name.replace(/"/g, "&quot;")}" data="mhtatt:${name.replace(/"/g, "%22")}"></object>`,
  );
}

const TITLE_STYLE_HINTS = ["calibri light", "font-size:20.0pt"];



const CZ_MONTHS: Record<string, string> = {
  ledna: "01", února: "02", března: "03", dubna: "04", května: "05",
  června: "06", července: "07", srpna: "08", září: "09", října: "10",
  listopadu: "11", prosince: "12",
};
const EN_MONTHS: Record<string, string> = {
  january: "01", february: "02", march: "03", april: "04", may: "05", june: "06",
  july: "07", august: "08", september: "09", october: "10", november: "11", december: "12",
};

const MHT_EXTS = new Set([".mht", ".mhtml"]);
