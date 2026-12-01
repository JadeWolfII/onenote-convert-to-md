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
  extractTags,
  htmlToMd,
  mdLink,
} from "./html-to-md.ts";
import { detectExtension, extFromUrl } from "./filetype.ts";
import { frontmatterBlock, parseFrontmatter } from "./frontmatter.ts";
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
  /**
   * Emit a YAML frontmatter block (title, created, modified, tags) at the
   * top of every page (default: true).
   */
  frontmatter?: boolean;
  /**
   * How to rewrite internal onenote: page links: "relative" (default) emits
   * a relative Markdown link to the target page's .md file; "wikilinks"
   * emits `[[Page Title]]` (Obsidian-style). Unmappable links are left as-is.
   */
  linkStyle?: "relative" | "wikilinks";
  /**
   * How to render OneNote highlights: "mark" (default) uses `==text==`;
   * "color" keeps the highlight color as `<mark style="background-color:…">`.
   */
  highlightStyle?: "mark" | "color";
  /**
   * Use the note (page) name as the page's H1 title when the body has no
   * heading of its own (default: true).
   */
  noteNameAsTitle?: boolean;
  /**
   * On re-export over an existing file, keep the YAML frontmatter properties
   * already present in it (the exporter's own title/created/modified/tags
   * are recomputed and win) (default: true).
   */
  importYamlProperties?: boolean;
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
  /** Computed in the plan pass. */
  out?: PageOut;
}

/** A page's planned output location. */
interface PageOut {
  pageBase: string;
  /** Directory containing the page's .md (or the folder, for subpage parents). */
  dir: string;
  /** Directory the page's subpages are written into. */
  pageDir: string;
  hasChildren: boolean;
  /** Absolute path of the page's .md file. */
  absFile: string;
  /** The .md path relative to the notebook dir, posix separators. */
  relToNb: string;
}

/** page-id GUID from an `onenote:` URL, lowercased, braces stripped. */
function pageIdFromUrl(url: string): string | null {
  const m = /page-id=\??\{?([0-9a-fA-F-]{36})\}?/i.exec(url);
  return m ? m[1].toLowerCase() : null;
}

/** page-id GUID from an internal `onenote:` link href; null for other links. */
function pageIdFromOnNoteLink(href: string): string | null {
  return /^onenote:/i.test(href) ? pageIdFromUrl(href) : null;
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
  //
  // Two passes: first plan the whole output tree (section/group folders,
  // page files) and build the page-id → output-path map used to rewrite
  // internal onenote: links; then write the pages. The plan pass performs
  // the same name-dedupe calls in the same order the write pass uses, so
  // file/folder names are stable between the passes.
  const frontmatterEnabled = opts.frontmatter ?? true;
  const linkStyle = opts.linkStyle ?? "relative";
  const noteNameAsTitle = opts.noteNameAsTitle ?? true;
  const importYamlProperties = opts.importYamlProperties ?? true;

  /** page id (lowercased, braces stripped) → output path relative to notebookDir. */
  const pageTargets = new Map<string, { relFile: string; title: string }>();

  const registerPage = (node: PageNode): void => {
    const out = node.out!;
    const entry = { relFile: out.relToNb, title: node.page.title?.trim() || "Untitled" };
    pageTargets.set(node.page.id.toLowerCase().replace(/[{}]/g, ""), entry);
    const guid = pageIdFromUrl(node.page.oneNoteClientUrl ?? "");
    if (guid) pageTargets.set(guid, entry);
  };

  // Build the page tree from the flat listing (OneNote orders subpages
  // right after their parent; `level` is the nesting depth).
  const buildTree = (pages: PageMeta[]): PageNode[] => {
    const roots: PageNode[] = [];
    const stack: PageNode[] = [];
    for (const page of pages) {
      const node: PageNode = { page, children: [] };
      const level = Math.max(0, page.level ?? 0);
      while (stack.length > level) stack.pop();
      if (stack.length === 0) roots.push(node);
      else stack[stack.length - 1].children.push(node);
      stack.push(node);
    }
    return roots;
  };

  interface SectionPlan {
    sectionDir: string;
    roots: PageNode[];
  }
  const sectionPlans: SectionPlan[] = [];

  const planSection = async (section: Section, dir: string): Promise<void> => {
    const sectionDir = path.join(
      dir,
      uniqueName(stateFor(dir).usedNames, sanitizeFilename(section.displayName)),
    );
    const roots = buildTree(await api.listPages(section.id));
    const assign = (node: PageNode, dir: string): void => {
      const st = stateFor(dir);
      const pageBase = uniqueName(st.usedNames, sanitizeFilename(node.page.title || "Untitled"));
      // A page with subpages becomes a folder with a same-named .md inside.
      const hasChildren = node.children.length > 0;
      const pageDir = hasChildren ? path.join(dir, pageBase) : dir;
      if (hasChildren) {
        stateFor(pageDir).usedNames.add(pageBase + ".md"); // reserved for the parent's own file
      }
      const relFile = hasChildren ? `${pageBase}/${pageBase}.md` : `${pageBase}.md`;
      const absFile = path.join(dir, relFile);
      node.out = {
        pageBase,
        dir,
        pageDir,
        hasChildren,
        absFile,
        relToNb: path.relative(notebookDir, absFile).split(path.sep).join("/"),
      };
      registerPage(node);
      for (const child of node.children) assign(child, pageDir);
    };
    for (const root of roots) assign(root, sectionDir);
    sectionPlans.push({ sectionDir, roots });
  };

  const planGroup = async (group: SectionGroup, dir: string): Promise<void> => {
    const groupDir = path.join(
      dir,
      uniqueName(stateFor(dir).usedNames, sanitizeFilename(group.displayName)),
    );
    for (const s of await api.listSectionsInGroup(group.id)) {
      if (isSelected(s)) await planSection(s, groupDir);
    }
    for (const g of await api.listChildSectionGroups(group.id)) await planGroup(g, groupDir);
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
    await planSection(section, notebookDir);
  }
  for (const group of await api.listSectionGroups(notebook.id)) {
    await planGroup(group, notebookDir);
  }

  // --- write pass -----------------------------------------------------------

  /** Rewrites an internal onenote: page link per the link style; null = leave as-is. */
  const resolvePageLink = (href: string, text: string, fromFile: string): string | null => {
    const guid = pageIdFromOnNoteLink(href);
    if (!guid) return null;
    const target = pageTargets.get(guid);
    if (!target) return null;
    if (linkStyle === "wikilinks") {
      const title = target.title.replace(/[[\]]/g, "");
      const alias = text.replace(/[[\]]/g, "");
      return alias && alias !== target.title ? `[[${title}|${alias}]]` : `[[${title}]]`;
    }
    const rel = path
      .relative(path.dirname(fromFile), path.join(notebookDir, target.relFile))
      .split(path.sep)
      .join("/");
    return mdLink(text, encodeMdPath(rel));
  };

  const writePage = async (node: PageNode): Promise<void> => {
    const out = node.out!;
    if (out.hasChildren) await fs.mkdir(out.pageDir, { recursive: true });
    try {
      await writePageContent(node, out);
    } catch (err) {
      errors++;
      log(`warning: could not export page "${node.page.title}": ${(err as Error).message}`);
    }
    for (const child of node.children) await writePage(child);
  };

  const writePageContent = async (node: PageNode, out: PageOut): Promise<void> => {
    const pageBase = out.pageBase;
    const pageDir = out.pageDir;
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

    let body = htmlToMd(html, {
      imageResolver: (src, alt) => {
        const local = imagePaths.get(src);
        return local ? `![${alt}](${local})` : null;
      },
      // Internal onenote: page links are rewritten to the target page's
      // output file (relative) or a [[wikilink]]; other links pass through.
      linkResolver: (href, text) => resolvePageLink(href, text, out.absFile),
      // Downloaded attachments are hoisted to a trailing "## Attachments"
      // section; the inline spot keeps a cross-link.
      attachmentResolver: (href) => pageState.attachmentPaths.get(href) ?? null,
      highlightStyle: opts.highlightStyle,
    }).trim();
    // Title: prepend the page (note) name as H1 unless disabled or the body
    // already starts with a heading (OneNote renders the title in the body
    // when shown).
    const displayTitle = node.page.title?.trim() || "Untitled";
    if (noteNameAsTitle && !body.startsWith("# ")) {
      body = `# ${displayTitle}` + (body ? `\n\n${body}` : "");
    }
    let md = body;
    if (frontmatterEnabled) {
      // Re-export over an existing file: keep the YAML properties already
      // there (user-added keys survive; our managed keys are recomputed).
      let imported: Map<string, string> | undefined;
      if (importYamlProperties) {
        try {
          imported = parseFrontmatter(await fs.readFile(out.absFile, "utf8"));
        } catch {
          // no existing file (or unreadable) — nothing to import
        }
      }
      md = `${frontmatterBlock(node.page, extractTags(html), imported)}\n\n${body}`;
    }
    await fs.writeFile(out.absFile, md + "\n", "utf8");
    pages++;
    log(`exported ${out.relToNb}`);
  };

  for (const plan of sectionPlans) {
    await fs.mkdir(plan.sectionDir, { recursive: true });
    for (const root of plan.roots) await writePage(root);
  }

  return { notebookDir, pages, images, attachments, errors };
}
