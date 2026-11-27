// Exports one OneNote notebook as a tree of Markdown files:
//
//   <out>/<notebook>/<section>/<page>.md
//   <out>/<notebook>/attachments/<image files>

import fs from "node:fs/promises";
import path from "node:path";
import { extractImageSrcs, htmlToMd } from "./html-to-md.ts";
import type { OneNoteApi } from "./graph/client.ts";
import { sanitizeFilename, uniqueName } from "./sanitize.ts";

export interface ExportOptions {
  /** Notebook name or id. */
  notebook: string;
  outDir: string;
  log?: (message: string) => void;
}

export interface ExportResult {
  notebookDir: string;
  pages: number;
  attachments: number;
}

const EXT_BY_CONTENT_TYPE: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/svg+xml": ".svg",
  "image/webp": ".webp",
  "image/bmp": ".bmp",
};

function extFromUrl(url: string): string | null {
  try {
    const ext = path.extname(new URL(url).pathname);
    return /^\.[a-z0-9]{1,5}$/i.test(ext) ? ext : null;
  } catch {
    return null;
  }
}

export async function exportNotebook(
  api: OneNoteApi,
  opts: ExportOptions,
): Promise<ExportResult> {
  const log = opts.log ?? (() => {});
  const notebooks = await api.listNotebooks();
  const notebook =
    notebooks.find((n) => n.id === opts.notebook) ??
    notebooks.find((n) => n.displayName.toLowerCase() === opts.notebook.toLowerCase());
  if (!notebook) {
    const available = notebooks.map((n) => n.displayName).join(", ") || "(none)";
    throw new Error(`Notebook not found: ${opts.notebook}. Available notebooks: ${available}`);
  }

  const notebookDir = path.join(opts.outDir, sanitizeFilename(notebook.displayName));
  const attachmentsDir = path.join(notebookDir, "attachments");
  await fs.mkdir(attachmentsDir, { recursive: true });

  const usedDirs = new Set<string>();
  const usedAttachments = new Set<string>();
  // src → local markdown path, shared across pages so an image used on
  // several pages is downloaded once.
  const imagePaths = new Map<string, string>();
  let imageCounter = 0;
  let pages = 0;
  let attachments = 0;

  const sections = await api.listSections(notebook.id);
  for (const section of sections) {
    const sectionDir = path.join(
      notebookDir,
      uniqueName(usedDirs, sanitizeFilename(section.displayName)),
    );
    await fs.mkdir(sectionDir, { recursive: true });
    const usedFiles = new Set<string>();

    for (const page of await api.listPages(section.id)) {
      const html = await api.getPageHtml(page.id);

      // Download images first so the converter can rewrite them to local paths.
      for (const src of extractImageSrcs(html)) {
        if (imagePaths.has(src)) continue;
        try {
          const { data, contentType } = await api.fetchResource(src);
          const base = contentType?.split(";")[0].trim().toLowerCase();
          const ext = (base && EXT_BY_CONTENT_TYPE[base]) || extFromUrl(src) || ".bin";
          const urlName = extFromUrl(src)
            ? path.basename(new URL(src).pathname).slice(0, -extFromUrl(src)!.length)
            : "";
          const baseName = sanitizeFilename(urlName || `image-${++imageCounter}`);
          const fileName = uniqueName(usedAttachments, baseName + ext);
          await fs.writeFile(path.join(attachmentsDir, fileName), data);
          imagePaths.set(src, `attachments/${fileName}`);
          attachments++;
        } catch (err) {
          log(`warning: could not download image ${src}: ${(err as Error).message}`);
        }
      }

      const md = htmlToMd(html, {
        imageResolver: (src, alt) => {
          const local = imagePaths.get(src);
          return local ? `![${alt}](${local})` : null;
        },
      });
      const fileName = uniqueName(usedFiles, sanitizeFilename(page.title || "Untitled")) + ".md";
      await fs.writeFile(path.join(sectionDir, fileName), md.trim() + "\n", "utf8");
      pages++;
      log(`exported ${path.relative(notebookDir, path.join(sectionDir, fileName))}`);
    }
  }

  return { notebookDir, pages, attachments };
}
