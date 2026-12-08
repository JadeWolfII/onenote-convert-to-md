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
import { existsSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  encodeMdPath,
  extractAttachmentLinks,
  extractImageSrcs,
  extractTags,
  htmlToMd,
  mdLink,
} from "./html-to-md.ts";
import { detectExtension, extFromUrl } from "./filetype.ts";
import { detectCodeLanguages, tidyProseEntities } from "./code-lang.ts";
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
  /**
   * What to do when an output file already exists on disk: "skip" (default —
   * keep the existing file and report it), "overwrite" (rewrite it), "rename"
   * (write next to it as `<name>-2<ext>`, …).
   */
  onConflict?: "skip" | "overwrite" | "rename";
  /**
   * Report what would be exported (manifest + diff vs. the previous export
   * history) without writing anything (default: false).
   */
  dryRun?: boolean;
  /**
   * Tag code blocks with the programming language via ML detection:
   * "marked" (default) tags only the renderer-identified fences (OneNote-
   * marked monospace/`<pre>` blocks), "thorough" additionally tests whole
   * plain-text segments as one snippet each, "aggressive" (experimental)
   * also inspects every plain paragraph (use a higher confidence then),
   * "off" disables.
   */
  codeLanguageDetection?: "thorough" | "marked" | "aggressive" | "off";
  /**
   * Minimum detection confidence (0–1) for a code block to get a language
   * tag (default: 0.2 — calibrated for the model spreading probability over
   * 54 classes; prose measures ≤ ~0.05).
   */
  codeLanguageConfidence?: number;
  /**
   * Languages never tagged (model ids or fence tags, case-insensitive).
   * Default ["markdown"] — this tool converts TO Markdown, so a markdown
   * tag is never useful (and image/link-only blocks get misread as Markdown).
   */
  codeLanguageExclude?: string[];
  /**
   * Refine detected `sql` fences to sub-dialect tags (plsql/tsql/…)
   * (default: false — plain `sql`, which all renderers incl. Obsidian
   * highlight).
   */
  sqlDialects?: boolean;
  /**
   * Debug mode: also write each page's raw OneNote HTML (the Graph page
   * content response, unmodified) to `<pageDir>/_source/<pageBase>.html`,
   * next to `_images/`/`_attachments/` — to inspect the real source when
   * output looks wrong (default: false).
   */
  debugSource?: boolean;
  /**
   * Called for each page as it is written (write pass only — not in dry-run)
   * with the 1-based page index, the total planned page count, the page title
   * and its section — for progress UI (default: no-op).
   */
  onPageProgress?: (info: PageProgress) => void;
}

/** Per-page progress info reported via `ExportOptions.onPageProgress`. */
export interface PageProgress {
  /** 1-based index of the page currently being written. */
  page: number;
  /** Total planned pages in this notebook export. */
  total: number;
  /** Page title ("Untitled" when empty). */
  title: string;
  /** Display name of the section the page belongs to. */
  section: string;
}

/** Name of the per-notebook export-history file written into the notebook dir. */
export const HISTORY_FILE = ".onenote-export.json";

/** One planned output file in a dry-run manifest. */
export interface ManifestEntry {
  /** Path relative to the notebook dir, posix separators. */
  file: string;
  kind: "page" | "image" | "attachment" | "source";
}

/** Diff of this export against the previous history file. */
export interface ExportDiff {
  added: string[];
  changed: string[];
  unchanged: number;
  removed: string[];
}

export interface ExportResult {
  notebookDir: string;
  pages: number;
  images: number;
  attachments: number;
  /** Pages that failed to export (logged as warnings, skipped). */
  errors: number;
  /** Pages skipped because the output file already exists (onConflict "skip"). */
  skipped: number;
  /** Dry-run only: the planned output files. */
  manifest?: ManifestEntry[];
  /** Diff against the previous `.onenote-export.json` (when one existed). */
  diff?: ExportDiff;
}

interface HistoryFile {
  notebookId: string;
  notebook: string;
  exportedAt: string;
  /** Output path relative to the notebook dir (posix) → sha1 hex. */
  files: Record<string, string>;
}

function sha1(data: Buffer | string): string {
  return createHash("sha1").update(data).digest("hex");
}

async function sha1File(abs: string): Promise<string | null> {
  try {
    return sha1(await fs.readFile(abs));
  } catch {
    return null;
  }
}

/** Hashes every file under `dir` (except the history file) into rel posix path → sha1. */
async function hashTree(dir: string, base: string, out: Map<string, string>): Promise<void> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) await hashTree(abs, base, out);
    else if (e.name !== HISTORY_FILE) {
      const sha = await sha1File(abs);
      if (sha) out.set(path.relative(base, abs).split(path.sep).join("/"), sha);
    }
  }
}

/**
 * Dry-run: sha of a planned file. Resource names guess the extension (no
 * download), so fall back to matching a sibling file with the same stem.
 */
async function shaOfPlanned(notebookDir: string, rel: string): Promise<string | null> {
  const abs = path.join(notebookDir, rel);
  const direct = await sha1File(abs);
  if (direct) return direct;
  const stem = path.basename(abs, path.extname(abs));
  try {
    for (const f of await fs.readdir(path.dirname(abs))) {
      if (path.basename(f, path.extname(f)) === stem) return sha1File(path.join(path.dirname(abs), f));
    }
  } catch {
    // directory does not exist — nothing on disk
  }
  return null;
}

/**
 * Conflict resolution for one output file: returns the path to write, or
 * null to skip (policy "skip" and the file exists). "rename" picks the first
 * free `<stem>-<n><ext>` variant.
 */
function resolveConflict(
  absFile: string,
  policy: "skip" | "overwrite" | "rename",
): string | null {
  if (policy === "overwrite") return absFile;
  if (!existsSync(absFile)) return absFile;
  if (policy === "skip") return null;
  const ext = path.extname(absFile);
  const stem = absFile.slice(0, -ext.length);
  let n = 2;
  while (existsSync(`${stem}-${n}${ext}`)) n++;
  return `${stem}-${n}${ext}`;
}

/**
 * Finds `_images/<pageBase>_<n>.<ext>` already on disk (a previous export's
 * download of the n-th image slot), or null when the directory/file is
 * missing. Used as a fallback when the Graph download of that slot fails.
 */
async function existingImageForSlot(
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

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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
  /** Set in the plan pass when onConflict "skip" found an existing file. */
  skipWrite?: boolean;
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
  const onConflict = opts.onConflict ?? "skip";
  const dryRun = opts.dryRun ?? false;
  const debugSource = opts.debugSource ?? false;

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
  let skipped = 0;

  // Previous export history (for the diff report); read-only here.
  const historyPath = path.join(notebookDir, HISTORY_FILE);
  let prevHistory: HistoryFile | null = null;
  try {
    prevHistory = JSON.parse(await fs.readFile(historyPath, "utf8")) as HistoryFile;
  } catch {
    // no history yet (or unreadable) — everything counts as added
  }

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
    section: string;
    roots: PageNode[];
  }
  const sectionPlans: SectionPlan[] = [];

  const sectionFilter = opts.sections?.length
    ? new Set(opts.sections.map((s) => s.toLowerCase()))
    : null;
  const isSelected = (s: Section): boolean =>
    !sectionFilter ||
    sectionFilter.has(s.id.toLowerCase()) ||
    sectionFilter.has(s.displayName.toLowerCase());

  // --- collect phase: all Graph listing reads run concurrently -------------
  // The plan itself stays sequential (name-dedupe order must be deterministic,
  // so file/folder names are stable between passes and runs), but sections,
  // groups and every section's page listing (which probes one request per
  // hierarchy level) are prefetched in parallel — this is what used to make
  // the first page wait on many sequential roundtrips.
  type PlanRef =
    | { kind: "section"; section: Section; chain: SectionGroup[] }
    | { kind: "group"; chain: SectionGroup[] };
  const collectGroupRefs = async (group: SectionGroup, chain: SectionGroup[]): Promise<PlanRef[]> => {
    const self: PlanRef = { kind: "group", chain: [...chain, group] };
    const [sections, childGroups] = await Promise.all([
      api.listSectionsInGroup(group.id),
      api.listChildSectionGroups(group.id),
    ]);
    const refs: PlanRef[] = [
      self,
      ...sections.filter(isSelected).map((section): PlanRef => ({ kind: "section", section, chain: [...chain, group] })),
    ];
    const childRefs = await Promise.all(childGroups.map((g) => collectGroupRefs(g, [...chain, group])));
    for (const r of childRefs) refs.push(...r);
    return refs;
  };

  const [rootSections, rootGroups] = await Promise.all([
    api.listSections(notebook.id),
    api.listSectionGroups(notebook.id),
  ]);
  const refs: PlanRef[] = [];
  const seenSectionIds = new Set<string>();
  for (const section of rootSections) {
    if (seenSectionIds.has(section.id) || !isSelected(section)) continue;
    seenSectionIds.add(section.id);
    refs.push({ kind: "section", section, chain: [] });
  }
  for (const group of rootGroups) refs.push(...(await collectGroupRefs(group, [])));

  const pagesBySection = new Map<string, PageMeta[]>();
  await Promise.all(
    [...new Set(refs.filter((r) => r.kind === "section").map((r) => (r as { section: Section }).section.id))].map(
      async (id) => {
        pagesBySection.set(id, await api.listPages(id));
      },
    ),
  );

  // --- plan phase: sequential, deterministic name assignment ----------------
  const groupDirById = new Map<string, string>();
  const dirForChain = (chain: SectionGroup[]): string => {
    let dir = notebookDir;
    for (const g of chain) {
      let d = groupDirById.get(g.id);
      if (!d) {
        d = path.join(dir, uniqueName(stateFor(dir).usedNames, sanitizeFilename(g.displayName)));
        groupDirById.set(g.id, d);
      }
      dir = d;
    }
    return dir;
  };

  const planSection = (section: Section, dir: string): void => {
    const sectionDir = path.join(
      dir,
      uniqueName(stateFor(dir).usedNames, sanitizeFilename(section.displayName)),
    );
    const roots = buildTree(pagesBySection.get(section.id) ?? []);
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
      // Conflict policy for the page file is resolved now (plan pass) so
      // that renamed targets are what internal links point to.
      if (!dryRun) {
        const target = resolveConflict(absFile, onConflict);
        if (target === null) node.skipWrite = true;
        else if (target !== absFile) {
          node.out.absFile = target;
          node.out.relToNb = path.relative(notebookDir, target).split(path.sep).join("/");
        }
      }
      registerPage(node);
      for (const child of node.children) assign(child, pageDir);
    };
    for (const root of roots) assign(root, sectionDir);
    sectionPlans.push({ sectionDir, section: section.displayName, roots });
  };

  for (const ref of refs) {
    const dir = dirForChain(ref.chain);
    if (ref.kind === "section") planSection(ref.section, dir);
  }

  // Total planned pages, for onPageProgress (write pass only).
  const countPages = (node: PageNode): number =>
    1 + node.children.reduce((sum, c) => sum + countPages(c), 0);
  let totalPages = 0;
  for (const plan of sectionPlans) for (const root of plan.roots) totalPages += countPages(root);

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

  let pageNo = 0;
  const writePage = async (node: PageNode, sectionName: string): Promise<void> => {
    pageNo++;
    opts.onPageProgress?.({
      page: pageNo,
      total: totalPages,
      title: node.page.title?.trim() || "Untitled",
      section: sectionName,
    });
    const out = node.out!;
    if (node.skipWrite) {
      skipped++;
      log(`skipped (exists): ${out.relToNb}`);
    } else {
      if (out.hasChildren) await fs.mkdir(out.pageDir, { recursive: true });
      try {
        await writePageContent(node, out);
      } catch (err) {
        errors++;
        log(`warning: could not export page "${node.page.title}": ${(err as Error).message}`);
      }
    }
    for (const child of node.children) await writePage(child, sectionName);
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

    // Debug mode: keep the raw OneNote HTML next to _images/_attachments.
    if (debugSource) {
      const sourceDir = path.join(pageDir, "_source");
      await fs.mkdir(sourceDir, { recursive: true });
      await fs.writeFile(path.join(sourceDir, `${pageBase}.html`), html, "utf8");
    }

    // Images first, so the converter can rewrite them to local paths.
    // src → markdown path for this page.
    const imagePaths = new Map<string, string>();
    const srcs = extractImageSrcs(html);
    for (let i = 0; i < srcs.length; i++) {
      const src = srcs[i];
      try {
        const { data, contentType } = await api.fetchResource(src);
        const ext = detectExtension(data, contentType, src);
        const planned = path.join(pageDir, "_images", `${pageBase}_${i + 1}${ext}`);
        let fileName = uniqueName(pageState.usedImages, path.basename(planned));
        const target = resolveConflict(path.join(pageDir, "_images", fileName), onConflict);
        if (target !== null) {
          if (path.basename(target) !== fileName) {
            fileName = path.basename(target);
            pageState.usedImages.add(fileName);
          }
          pageState.imagesDir ??= await ensureSubdir("_images");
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
          pageState.usedImages.add(existing);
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
        let fileName = uniqueName(pageState.usedAttachments, candidate);
        const target = resolveConflict(path.join(pageDir, "_attachments", fileName), onConflict);
        if (target !== null) {
          if (path.basename(target) !== fileName) {
            fileName = path.basename(target);
            pageState.usedAttachments.add(fileName);
          }
          pageState.attachmentsDir ??= await ensureSubdir("_attachments");
          await fs.writeFile(target, data);
        }
        // "skip" + existing file: reference it without rewriting.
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
    // Async post-pass: tag bare code fences with the detected language.
    // Best-effort: if the detection model cannot load (e.g. bundled
    // extension without the model files), warn once and keep bare fences.
    const codeScope = opts.codeLanguageDetection ?? "marked";
    if (codeScope !== "off") {
      let warnedCodeLang = false;
      body = (
        await detectCodeLanguages(body, {
          scope: codeScope,
          confidence: opts.codeLanguageConfidence,
          exclude: opts.codeLanguageExclude,
          sqlDialects: opts.sqlDialects,
          onWarning: (m) => {
            if (!warnedCodeLang) {
              warnedCodeLang = true;
              log(`warning: ${m}`);
            }
          },
        })
      ).trim();
    }
    // Prose whitespace entities: single &nbsp; → plain space (runs stay —
    // alignment/indent markers); fences keep real spaces via rawCodeFromMd.
    body = tidyProseEntities(body);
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

  // --- write pass (skipped entirely in dry-run) ------------------------------
  const manifest: ManifestEntry[] = [];
  if (!dryRun) {
    await fs.mkdir(notebookDir, { recursive: true });
    for (const plan of sectionPlans) {
      await fs.mkdir(plan.sectionDir, { recursive: true });
      for (const root of plan.roots) await writePage(root, plan.section);
    }
    // History: sha1 per output file on disk (covers files kept via
    // onConflict "skip" too), for the next run's diff report.
    const onDisk = new Map<string, string>();
    await hashTree(notebookDir, notebookDir, onDisk);
    const history: HistoryFile = {
      notebookId: notebook.id,
      notebook: notebook.displayName,
      exportedAt: new Date().toISOString(),
      files: Object.fromEntries(onDisk),
    };
    await fs.writeFile(historyPath, JSON.stringify(history, null, 2) + "\n", "utf8");
  } else {
    // Dry-run manifest: page HTML is fetched (read-only) so images and
    // attachments can be listed; nothing is downloaded or written.
    const collect = async (node: PageNode): Promise<void> => {
      const out = node.out!;
      manifest.push({ file: out.relToNb, kind: "page" });
      if (debugSource) {
        manifest.push({ file: `${path.relative(notebookDir, out.pageDir).split(path.sep).join("/")}/_source/${out.pageBase}.html`, kind: "source" });
      }
      const pageDirRel = path.relative(notebookDir, out.pageDir).split(path.sep).join("/");
      const st = stateFor(out.pageDir);
      let html = "";
      try {
        html = await api.getPageHtml(node.page.id);
      } catch (err) {
        errors++;
        log(`warning: could not read page "${node.page.title}": ${(err as Error).message}`);
      }
      const srcs = extractImageSrcs(html);
      for (let i = 0; i < srcs.length; i++) {
        const name = uniqueName(st.usedImages, `${out.pageBase}_${i + 1}${extFromUrl(srcs[i]) || ".img"}`);
        manifest.push({ file: `${pageDirRel}/_images/${name}`, kind: "image" });
      }
      for (const { href, text } of extractAttachmentLinks(html)) {
        if (st.attachmentPaths.has(href)) continue;
        const urlName = baseNameFromUrl(href);
        const urlExt = extFromUrl(href);
        const textExt = path.extname(text);
        let candidate: string;
        if (text && textExt) candidate = sanitizeFilename(text);
        else if (urlName && urlExt) candidate = sanitizeFilename(urlName);
        else candidate = (sanitizeFilename(urlName || text) || "attachment") + (urlExt || ".bin");
        if (st.usedAttachments.has(candidate)) {
          const ext = path.extname(candidate);
          candidate = `${candidate.slice(0, -ext.length)}_${abbreviateName(out.pageBase)}${ext}`;
        }
        const name = uniqueName(st.usedAttachments, candidate);
        st.attachmentPaths.set(href, name);
        manifest.push({ file: `${pageDirRel}/_attachments/${name}`, kind: "attachment" });
      }
      for (const child of node.children) await collect(child);
    };
    for (const plan of sectionPlans) {
      for (const root of plan.roots) await collect(root);
    }
    pages = manifest.filter((m) => m.kind === "page").length;
    images = manifest.filter((m) => m.kind === "image").length;
    attachments = manifest.filter((m) => m.kind === "attachment").length;
    for (const m of manifest) log(`dry-run: would export ${m.kind} ${m.file}`);
  }

  // --- diff against the previous history --------------------------------------
  let diff: ExportDiff | undefined;
  if (prevHistory) {
    const prev = prevHistory.files;
    // Dry-run resource names guess the extension — match history entries by
    // path-without-extension as well as by exact path.
    const stemKey = (rel: string): string => {
      const i = rel.lastIndexOf("/");
      const dir = i === -1 ? "" : rel.slice(0, i + 1);
      const base = i === -1 ? rel : rel.slice(i + 1);
      return dir + base.slice(0, base.length - path.extname(base).length);
    };
    const prevByStem = new Map<string, string>();
    for (const k of Object.keys(prev)) prevByStem.set(stemKey(k), k);

    const current = new Map<string, string | null>();
    if (dryRun) {
      for (const m of manifest) current.set(m.file, await shaOfPlanned(notebookDir, m.file));
    } else {
      await hashTree(notebookDir, notebookDir, current as Map<string, string>);
    }
    diff = { added: [], changed: [], unchanged: 0, removed: [] };
    const matchedPrev = new Set<string>();
    for (const [rel, sha] of current) {
      const prevKey = rel in prev ? rel : prevByStem.get(stemKey(rel));
      if (prevKey === undefined || sha === null) diff.added.push(rel);
      else {
        matchedPrev.add(prevKey);
        if (prev[prevKey] !== sha) diff.changed.push(rel);
        else diff.unchanged++;
      }
    }
    for (const rel of Object.keys(prev)) if (!matchedPrev.has(rel)) diff.removed.push(rel);
    log(
      `diff vs ${HISTORY_FILE}: ${diff.added.length} added, ${diff.changed.length} changed, ` +
        `${diff.unchanged} unchanged, ${diff.removed.length} removed`,
    );
  }

  return {
    notebookDir,
    pages,
    images,
    attachments,
    errors,
    skipped,
    ...(dryRun ? { manifest } : {}),
    ...(diff ? { diff } : {}),
  };
}

// --- batch export (plan #2 step 4) ------------------------------------------

export interface BatchProgress {
  /** 1-based index of the notebook currently exporting. */
  notebookIndex: number;
  notebooksTotal: number;
  /** Notebook display name. */
  notebook: string;
  phase: "start" | "done";
  result?: ExportResult;
}

export interface BatchOptions extends Omit<ExportOptions, "notebook"> {
  /** Notebook names or ids to export, in order. */
  notebooks: string[];
  /** Aborted between notebooks (and passed on to callers' HTTP layer). */
  signal?: AbortSignal;
  onProgress?: (info: BatchProgress) => void;
}

export interface BatchResult {
  results: ExportResult[];
  totalPages: number;
  totalImages: number;
  totalAttachments: number;
  totalErrors: number;
  totalSkipped: number;
}

/**
 * Exports several notebooks sequentially into `<outDir>/<notebook>/`.
 * Reports combined progress via `onProgress`; an aborted `signal` stops
 * between notebooks (a `DOMException`-style AbortError is thrown).
 */
export async function exportNotebooks(api: OneNoteApi, opts: BatchOptions): Promise<BatchResult> {
  const { notebooks, signal, onProgress, ...rest } = opts;
  const results: ExportResult[] = [];
  let totalPages = 0, totalImages = 0, totalAttachments = 0, totalErrors = 0, totalSkipped = 0;

  const all = await api.listNotebooks();
  const resolved: string[] = [];
  for (const wanted of notebooks) {
    const nb =
      all.find((n) => n.id === wanted) ??
      all.find((n) => n.displayName.toLowerCase() === wanted.toLowerCase());
    if (!nb) {
      const available = all.map((n) => n.displayName).join(", ") || "(none)";
      throw new Error(`Notebook not found: ${wanted}. Available notebooks: ${available}`);
    }
    resolved.push(nb.id);
  }

  for (let i = 0; i < resolved.length; i++) {
    if (signal?.aborted) throw new Error("Export aborted");
    const nb = all.find((n) => n.id === resolved[i])!;
    onProgress?.({ notebookIndex: i + 1, notebooksTotal: resolved.length, notebook: nb.displayName, phase: "start" });
    const r = await exportNotebook(api, { ...rest, notebook: nb.id });
    results.push(r);
    totalPages += r.pages; totalImages += r.images; totalAttachments += r.attachments;
    totalErrors += r.errors; totalSkipped += r.skipped;
    onProgress?.({ notebookIndex: i + 1, notebooksTotal: resolved.length, notebook: nb.displayName, phase: "done", result: r });
  }
  return { results, totalPages, totalImages, totalAttachments, totalErrors, totalSkipped };
}
