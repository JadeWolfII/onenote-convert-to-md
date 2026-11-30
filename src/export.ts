// Exports one OneNote notebook as a tree of Markdown files:
//
//   <out>/<notebook>/<section>/<page>.md                  (leaf page)
//   <out>/<notebook>/<section>/<page>/<page>.md            (page with subpages)
//   <out>/<notebook>/<section>/<page>/<subpage>.md         (subpage)
//   <out>/<notebook>/<section>/_images/<page>_<n>.<real ext>
//   <out>/<notebook>/<section>/_attachments/<original file name>
//
// A page with subpages (OneNote `level` > 0) becomes a folder named after
// the page, containing a same-named `<page>.md` for its own content.
// Images are named `<page>_<n>` where n is the image's 1-based position in
// the page; the real extension is sniffed from the downloaded bytes (Graph
// often serves resources as application/octet-stream). Attachments keep
// their original file name; on a name clash within a folder a suffix with
// the abbreviated page name is added (`report_<page>.pdf`). `_images` and
// `_attachments` live next to the page's own .md file.

import fs from "node:fs/promises";
import path from "node:path";
import {
  encodeMdPath,
  extractAttachmentLinks,
  extractImageSrcs,
  htmlToMd,
} from "./html-to-md.ts";
import { detectExtension, extFromUrl } from "./filetype.ts";
import type { OneNoteApi } from "./graph/client.ts";
import type { PageMeta, Section, SectionGroup } from "./model.ts";
import { abbreviateName, sanitizeFilename, uniqueName } from "./sanitize.ts";

export interface ExportOptions {
  /** Notebook name or id. */
  notebook: string;
  outDir: string;
  log?: (message: string) => void;
  /**
   * Section ids or display names to include (case-insensitive; default:
   * all). Applies to root sections and sections inside groups.
   */
  sections?: string[];
}

export interface ExportResult {
  notebookDir: string;
  pages: number;
  images: number;
  attachments: number;
  /** Pages that failed to export (logged as warnings, skipped). */
  errors: number;
}

function baseNameFromUrl(url: string): string {
  try {
    const base = path.basename(new URL(url).pathname);
    // Graph resource URLs end in /content or /$value — not file names.
    return base && base !== "content" && base !== "$value" ? base : "";
  } catch {
    return "";
  }
}

interface PageNode {
  page: PageMeta;
  children: PageNode[];
}

/** Per-directory naming/dedupe state (files, folders, images, attachments). */
interface DirState {
  usedNames: Set<string>;
  usedImages: Set<string>;
  usedAttachments: Set<string>;
  imagesDir: string | null;
  attachmentsDir: string | null;
  /** href → markdown path, shared within the directory. */
  attachmentPaths: Map<string, string>;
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
  await fs.mkdir(notebookDir, { recursive: true });

  const dirStates = new Map<string, DirState>();
  const stateFor = (dir: string): DirState => {
    let s = dirStates.get(dir);
    if (!s) {
      s = {
        usedNames: new Set(),
        usedImages: new Set(),
        usedAttachments: new Set(),
        imagesDir: null,
        attachmentsDir: null,
        attachmentPaths: new Map(),
      };
      dirStates.set(dir, s);
    }
    return s;
  };

  let pages = 0;
  let images = 0;
  let attachments = 0;
  let errors = 0;

  // Sections and section groups, walked recursively — output folders mirror
  // the group nesting. A section reachable both via the notebook and a group
  // is exported once (deduped by id).
  const writeSection = async (section: Section, dir: string): Promise<void> => {
    const sectionDir = path.join(
      dir,
      uniqueName(stateFor(dir).usedNames, sanitizeFilename(section.displayName)),
    );
    await fs.mkdir(sectionDir, { recursive: true });

    // Build the page tree from the flat listing (OneNote orders subpages
    // right after their parent; `level` is the nesting depth).
    const roots: PageNode[] = [];
    const stack: PageNode[] = [];
    for (const page of await api.listPages(section.id)) {
      const node: PageNode = { page, children: [] };
      const level = Math.max(0, page.level ?? 0);
      while (stack.length > level) stack.pop();
      if (stack.length === 0) roots.push(node);
      else stack[stack.length - 1].children.push(node);
      stack.push(node);
    }

    const writePage = async (node: PageNode, dir: string): Promise<void> => {
      const st = stateFor(dir);
      const pageBase = uniqueName(st.usedNames, sanitizeFilename(node.page.title || "Untitled"));
      // A page with subpages becomes a folder with a same-named .md inside.
      const hasChildren = node.children.length > 0;
      const pageDir = hasChildren ? path.join(dir, pageBase) : dir;
      if (hasChildren) {
        await fs.mkdir(pageDir, { recursive: true });
        stateFor(pageDir).usedNames.add(pageBase + ".md"); // reserved for the parent's own file
      }
      try {
        await writePageContent(node, pageBase, dir, pageDir, hasChildren);
      } catch (err) {
        errors++;
        log(`warning: could not export page "${node.page.title}": ${(err as Error).message}`);
      }
      for (const child of node.children) await writePage(child, pageDir);
    };

    const writePageContent = async (
      node: PageNode,
      pageBase: string,
      dir: string,
      pageDir: string,
      hasChildren: boolean,
    ): Promise<void> => {
      const pageState = stateFor(pageDir);
      const ensureSubdir = async (name: "_images" | "_attachments"): Promise<string> => {
        const sub = path.join(pageDir, name);
        await fs.mkdir(sub, { recursive: true });
        return sub;
      };
      const html = await api.getPageHtml(node.page.id);

      // Images first, so the converter can rewrite them to local paths.
      // src → markdown path for this page.
      const imagePaths = new Map<string, string>();
      const srcs = extractImageSrcs(html);
      for (let i = 0; i < srcs.length; i++) {
        const src = srcs[i];
        try {
          const { data, contentType } = await api.fetchResource(src);
          const ext = detectExtension(data, contentType, src);
          const fileName = uniqueName(pageState.usedImages, `${pageBase}_${i + 1}${ext}`);
          pageState.imagesDir ??= await ensureSubdir("_images");
          await fs.writeFile(path.join(pageState.imagesDir, fileName), data);
          imagePaths.set(src, encodeMdPath(`_images/${fileName}`));
          images++;
        } catch (err) {
          log(`warning: could not download image ${src}: ${(err as Error).message}`);
        }
      }

      // Attachments (<object data-attachment>/resource links): keep the
      // original file name from the HTML when it has an extension (OneNote's
      // name is authoritative — Graph often serves these as octet-stream);
      // otherwise append the sniffed extension. On a clash, insert the
      // abbreviated page name before the extension.
      for (const { href, text } of extractAttachmentLinks(html)) {
        if (pageState.attachmentPaths.has(href)) continue;
        try {
          const { data, contentType } = await api.fetchResource(href);
          const urlName = baseNameFromUrl(href);
          const urlExt = extFromUrl(href);
          const textExt = path.extname(text);
          let candidate: string;
          if (text && textExt) candidate = sanitizeFilename(text);
          else if (urlName && urlExt) candidate = sanitizeFilename(urlName);
          else {
            const stem = sanitizeFilename(urlName || text) || "attachment";
            candidate = `${stem}${detectExtension(data, contentType, href)}`;
          }
          if (pageState.usedAttachments.has(candidate)) {
            const ext = path.extname(candidate);
            candidate = `${candidate.slice(0, -ext.length)}_${abbreviateName(pageBase)}${ext}`;
          }
          const fileName = uniqueName(pageState.usedAttachments, candidate);
          pageState.attachmentsDir ??= await ensureSubdir("_attachments");
          await fs.writeFile(path.join(pageState.attachmentsDir, fileName), data);
          pageState.attachmentPaths.set(href, encodeMdPath(`_attachments/${fileName}`));
          attachments++;
        } catch (err) {
          log(`warning: could not download attachment ${href}: ${(err as Error).message}`);
        }
      }

      let md = htmlToMd(html, {
        imageResolver: (src, alt) => {
          const local = imagePaths.get(src);
          return local ? `![${alt}](${local})` : null;
        },
        // Downloaded attachments are hoisted to a trailing "## Attachments"
        // section; the inline spot keeps a cross-link.
        attachmentResolver: (href) => pageState.attachmentPaths.get(href) ?? null,
      }).trim();
      // Title: prepend the page title as H1 unless the body already starts
      // with a heading (OneNote renders the title in the body when shown).
      const displayTitle = node.page.title?.trim() || "Untitled";
      if (!md.startsWith("# ")) md = `# ${displayTitle}` + (md ? `\n\n${md}` : "");
      const relFile = hasChildren
        ? path.join(pageBase, pageBase + ".md")
        : pageBase + ".md";
      await fs.writeFile(path.join(dir, relFile), md + "\n", "utf8");
      pages++;
      log(`exported ${path.relative(notebookDir, path.join(dir, relFile))}`);
    };

    for (const root of roots) await writePage(root, sectionDir);
  };

  const writeGroup = async (group: SectionGroup, dir: string): Promise<void> => {
    const groupDir = path.join(
      dir,
      uniqueName(stateFor(dir).usedNames, sanitizeFilename(group.displayName)),
    );
    await fs.mkdir(groupDir, { recursive: true });
    for (const s of await api.listSectionsInGroup(group.id)) {
      if (isSelected(s)) await writeSection(s, groupDir);
    }
    for (const g of await api.listChildSectionGroups(group.id)) await writeGroup(g, groupDir);
  };

  const sectionFilter = opts.sections?.length
    ? new Set(opts.sections.map((s) => s.toLowerCase()))
    : null;
  const isSelected = (s: Section): boolean =>
    !sectionFilter ||
    sectionFilter.has(s.id.toLowerCase()) ||
    sectionFilter.has(s.displayName.toLowerCase());

  const seenSectionIds = new Set<string>();
  for (const section of await api.listSections(notebook.id)) {
    if (seenSectionIds.has(section.id) || !isSelected(section)) continue;
    seenSectionIds.add(section.id);
    await writeSection(section, notebookDir);
  }
  for (const group of await api.listSectionGroups(notebook.id)) {
    await writeGroup(group, notebookDir);
  }

  return { notebookDir, pages, images, attachments, errors };
}
