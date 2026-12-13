// Shared resource downloading for OneNote page HTML: images (<img src>) and
// file attachments (<object data-attachment="…" data="…"> / Graph resource
// links) are downloaded into `_images/` / `_attachments/` next to the page's
// .md file, and the returned src/href → Markdown-path maps let the renderer
// rewrite them to local links.
//
// Used by the Graph export (export.ts — fetches through the authenticated
// client) and by the offline `convert` command (local-convert.ts — fetches
// plain internet URLs directly and Graph resource URLs through a client when
// a client id is configured). Non-http(s) references (e.g. onenote: links)
// cannot be downloaded and keep their original src/href.

import fs from "node:fs/promises";
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import {
  encodeMdPath,
  extractAttachmentLinks,
  extractImageSrcs,
} from "./html-to-md.ts";
import { detectExtension, extFromUrl } from "./filetype.ts";
import { abbreviateName, sanitizeFilename, uniqueName } from "./sanitize.ts";

/** Downloads one resource URL → bytes + content type (Graph client or plain fetch). */
export type ResourceFetcher = (
  url: string,
) => Promise<{ data: Buffer; contentType: string | null }>;

export type ConflictPolicy = "skip" | "overwrite" | "rename" | "update";

/**
 * Per-directory naming/dedupe state, shared by pages that write into the
 * same folder (a page and its subpages in the Graph export).
 */
export interface ResourceDirState {
  usedImages: Set<string>;
  usedAttachments: Set<string>;
  imagesDir: string | null;
  attachmentsDir: string | null;
  /** attachment href → Markdown path, shared within the directory. */
  attachmentPaths: Map<string, string>;
}

export function freshResourceDirState(): ResourceDirState {
  return {
    usedImages: new Set(),
    usedAttachments: new Set(),
    imagesDir: null,
    attachmentsDir: null,
    attachmentPaths: new Map(),
  };
}

export interface DownloadedResources {
  /** img src → Markdown path (`_images/<page>_<n>.<ext>`), percent-encoded. */
  imagePaths: Map<string, string>;
  /** attachment href → Markdown path (`_attachments/<name>`), percent-encoded. */
  attachmentPaths: Map<string, string>;
  /**
   * Attachments whose download failed but still got a reference
   * (attachmentRefsOnFailure) — name is the planned `_attachments/<name>` file.
   */
  missingAttachments: { href: string; name: string }[];
  images: number;
  attachments: number;
}

/**
 * Downloads every downloadable image/attachment reference in the page HTML
 * into `<pageDir>/_images` / `<pageDir>/_attachments`. Per-image failures
 * are logged and leave the original src (with a fallback to an already saved
 * `_images/<page>_<n>.<ext>` slot when present); per-attachment failures
 * likewise keep the original href.
 */
export async function downloadPageResources(
  html: string,
  opts: {
    pageDir: string;
    /** Base name for `<page>_<n>.<ext>` image files. */
    pageBase: string;
    fetchResource: ResourceFetcher;
    onConflict?: ConflictPolicy;
    log?: (message: string) => void;
    /** Shared per-directory state (fresh when omitted). */
    state?: ResourceDirState;
    /**
     * Also treat `<object data-attachment="…" data="https://…">` (any web
     * URL, not just a Graph resource URL) as a downloadable attachment.
     */
    webAttachments?: boolean;
    /**
     * Also treat `<object data-attachment="…" data="mhtatt:…">` (the .mht
     * importer's `<<file>>` placeholders) as downloadable attachments.
     */
    mhtAttachments?: boolean;
    /**
     * When a download fails, still record the planned `_attachments/<name>`
     * path for the reference (the .mht may not embed the binary — the link
     * then points at the place where the file can be put).
     */
    attachmentRefsOnFailure?: boolean;
  },
): Promise<DownloadedResources> {
  const log = opts.log ?? (() => {});
  const onConflict = opts.onConflict ?? "skip";
  const pageDir = opts.pageDir;
  const pageBase = opts.pageBase;
  const state = opts.state ?? freshResourceDirState();
  const ensureSubdir = async (name: "_images" | "_attachments"): Promise<string> => {
    const sub = path.join(pageDir, name);
    await fs.mkdir(sub, { recursive: true });
    return sub;
  };

  // Images first, so the converter can rewrite them to local paths.
  // src → markdown path for this page.
  const imagePaths = new Map<string, string>();
  let images = 0;
  const srcs = extractImageSrcs(html);
  for (let i = 0; i < srcs.length; i++) {
    const src = srcs[i];
    try {
      const { data, contentType } = await opts.fetchResource(src);
      const ext = detectExtension(data, contentType, src);
      const planned = path.join(pageDir, "_images", `${pageBase}_${i + 1}${ext}`);
      let fileName = uniqueName(state.usedImages, path.basename(planned));
      const target = resolveConflict(path.join(pageDir, "_images", fileName), onConflict);
      if (target !== null) {
        if (path.basename(target) !== fileName) {
          fileName = path.basename(target);
          state.usedImages.add(fileName);
        }
        state.imagesDir ??= await ensureSubdir("_images");
        await fs.writeFile(target, data);
      }
      // "skip" + existing file: reference it without rewriting.
      imagePaths.set(src, encodeMdPath(`_images/${fileName}`));
      images++;
    } catch (err) {
      log(`warning: could not download image ${src}: ${(err as Error).message}`);
      // Fall back to the file a previous export already saved for this
      // slot (_images/<page>_<i+1>.<ext>) — a local image that renders
      // beats the authenticated Graph URL, which is dead in a viewer.
      const existing = await existingImageForSlot(pageDir, pageBase, i + 1);
      if (existing) {
        state.usedImages.add(existing);
        imagePaths.set(src, encodeMdPath(`_images/${existing}`));
        log(`warning: using existing _images/${existing} for that image instead`);
      }
    }
  }

  // Attachments (<object data-attachment>/resource links): keep the
  // original file name from the HTML when it has an extension (OneNote's
  // name is authoritative — Graph often serves these as octet-stream);
  // otherwise append the sniffed extension. On a clash, insert the
  // abbreviated page name before the extension.
  let attachments = 0;
  const missingAttachments: { href: string; name: string }[] = [];
  for (const { href, text } of extractAttachmentLinks(html, {
    webObjects: opts.webAttachments,
    mhtAttachments: opts.mhtAttachments,
  })) {
    if (state.attachmentPaths.has(href)) continue;
    // Derive the file name up front so a failed download can still get a
    // stable _attachments/<name> reference (attachmentRefsOnFailure).
    const urlName = baseNameFromUrl(href);
    const urlExt = extFromUrl(href);
    const textExt = path.extname(text);
    const preCandidate =
      text && textExt ? sanitizeFilename(text) : urlName && urlExt ? sanitizeFilename(urlName) : "";
    try {
      const { data, contentType } = await opts.fetchResource(href);
      let candidate: string;
      if (text && textExt) candidate = sanitizeFilename(text);
      else if (urlName && urlExt) candidate = sanitizeFilename(urlName);
      else {
        const stem = sanitizeFilename(urlName || text) || "attachment";
        candidate = `${stem}${detectExtension(data, contentType, href)}`;
      }
      if (state.usedAttachments.has(candidate)) {
        const ext = path.extname(candidate);
        candidate = `${candidate.slice(0, -ext.length)}_${abbreviateName(pageBase)}${ext}`;
      }
      let fileName = uniqueName(state.usedAttachments, candidate);
      const target = resolveConflict(path.join(pageDir, "_attachments", fileName), onConflict);
      if (target !== null) {
        if (path.basename(target) !== fileName) {
          fileName = path.basename(target);
          state.usedAttachments.add(fileName);
        }
        state.attachmentsDir ??= await ensureSubdir("_attachments");
        await fs.writeFile(target, data);
      }
      // "skip" + existing file: reference it without rewriting.
      state.attachmentPaths.set(href, encodeMdPath(`_attachments/${fileName}`));
      attachments++;
    } catch (err) {
      log(`warning: could not download attachment ${href}: ${(err as Error).message}`);
      if (opts.attachmentRefsOnFailure && preCandidate) {
        state.attachmentPaths.set(href, encodeMdPath(`_attachments/${preCandidate}`));
        missingAttachments.push({ href, name: preCandidate });
      }
    }
  }

  return {
    imagePaths,
    attachmentPaths: state.attachmentPaths,
    missingAttachments,
    images,
    attachments,
  };
}

/**
 * Resolves a planned output file against an existing one per the conflict
 * policy: null to skip (policy "skip" and the file exists). "rename" picks
 * the first free `<stem>-<n><ext>` variant. "update" (cp -u semantics)
 * overwrites only when `sourceMtimeMs` is strictly newer than the existing
 * file's mtime; without a source timestamp it conservatively skips.
 */
export function resolveConflict(
  absFile: string,
  policy: ConflictPolicy,
  sourceMtimeMs?: number,
): string | null {
  if (policy === "overwrite") return absFile;
  if (!existsSync(absFile)) return absFile;
  if (policy === "skip") return null;
  if (policy === "update") {
    if (sourceMtimeMs === undefined) return null;
    return sourceMtimeMs > statSync(absFile).mtimeMs ? absFile : null;
  }
  const ext = path.extname(absFile);
  const stem = absFile.slice(0, -ext.length);
  let n = 2;
  while (existsSync(`${stem}-${n}${ext}`)) n++;
  return `${stem}-${n}${ext}`;
}

/**
 * Finds `_images/<pageBase>_<n>.<ext>` already on disk (a previous export's
 * download of the n-th image slot), or null when the directory/file is
 * missing. Used as a fallback when the download of that slot fails.
 */
export async function existingImageForSlot(
  pageDir: string,
  pageBase: string,
  n: number,
): Promise<string | null> {
  try {
    const names = await fs.readdir(path.join(pageDir, "_images"));
    const re = new RegExp(`^${escapeRegExp(pageBase)}_${n}\\.[^.]+$`);
    return names.find((name) => re.test(name)) ?? null;
  } catch {
    return null; // no _images dir yet
  }
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function baseNameFromUrl(url: string): string {
  try {
    const base = path.basename(new URL(url).pathname);
    // Graph resource URLs end in /content or /$value — not file names.
    return base && base !== "content" && base !== "$value" ? base : "";
  } catch {
    return "";
  }
}
