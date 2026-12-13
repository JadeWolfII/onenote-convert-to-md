// `.one` section-file import for the `local` command: parses an MS-ONESTORE
// revision store and writes <outDir>/<sectionBase>/<page>.md plus the shared
// `_images/` / `_attachments/` folders — the same layout as the .mht import.

import * as fs from "node:fs/promises";
import * as path from "node:path";
import { sanitizeFilename, uniqueName } from "../sanitize.ts";
import { resolveConflict } from "../resources.ts";
import { OneStoreError } from "./onestore.ts";
import { parseOneStoreFile } from "./one-store.ts";
import { buildSection } from "./one-doc.ts";
import { renderOnePage } from "./one-md.ts";

export interface LocalOneOptions {
  outDir: string;
  onConflict?: "skip" | "overwrite" | "rename" | "update";
  frontmatter?: boolean;
  log?: (msg: string) => void;
  /**
   * mtime of the source file (the `.one`, or the `.onepkg` for package
   * entries) — used by onConflict "update" to compare against existing
   * output files.
   */
  sourceMtime?: number;
}

export interface LocalOneResult {
  dir: string;
  pages: number;
  images: number;
  attachments: number;
  skipped: number;
}

/**
 * Converts one `.one` section file into <outDir>/<sectionBase>/<page>.md.
 * `defaultTitle` is used for the section name (usually the file base name).
 */
export async function convertOneFile(oneFile: string, opts: LocalOneOptions): Promise<LocalOneResult> {
  const sourceMtime = (await fs.stat(oneFile)).mtimeMs;
  return convertOneData(path.basename(oneFile, path.extname(oneFile)), await fs.readFile(oneFile), {
    ...opts,
    sourceMtime: opts.sourceMtime ?? sourceMtime,
  });
}

/**
 * Converts an in-memory `.one` section (e.g. extracted from a `.onepkg`
 * package) into <outDir>/<sectionBase>/<page>.md. `name` is the section
 * file's base name, used for the output folder and default title.
 */
export async function convertOneData(name: string, data: Buffer, opts: LocalOneOptions): Promise<LocalOneResult> {
  const log = opts.log ?? (() => {});
  const onConflict = opts.onConflict ?? "skip";
  const base = name;
  const store = parseOneStoreFile(data);
  const section = buildSection(store, base);
  const dir = path.join(opts.outDir, sanitizeFilename(section.name));
  await fs.mkdir(dir, { recursive: true });

  const usedNames = new Set<string>();
  let images = 0;
  let attachments = 0;
  let skipped = 0;
  for (const page of section.pages) {
    const pageBase = uniqueName(usedNames, sanitizeFilename(page.title) || "Untitled");
    const mdFile = resolveConflict(path.join(dir, `${pageBase}.md`), onConflict, opts.sourceMtime);
    if (mdFile === null) {
      skipped++;
      log(`skip: ${page.title} (exists)`);
      continue;
    }
    const rendered = renderOnePage(page, {
      imageDir: "_images",
      attachmentDir: "_attachments",
      pageBase,
      section: section.name,
      frontmatter: opts.frontmatter,
    });
    await fs.writeFile(mdFile, rendered.markdown + "\n", "utf8");
    for (const asset of rendered.assets) {
      const target = resolveConflict(path.join(dir, asset.relativePath), onConflict);
      if (target === null) continue;
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, asset.data);
      if (asset.relativePath.startsWith("_images/")) images++;
      else attachments++;
    }
    log(`converted: ${page.title} → ${path.relative(opts.outDir, mdFile)}`);
  }
  return { dir, pages: section.pages.length - skipped, images, attachments, skipped };
}

/** Collects `.one` section files from a file or directory (recursive). */
export async function collectOneFiles(target: string): Promise<string[]> {
  const stat = await fs.stat(target).catch(() => null);
  if (!stat) return [];
  if (stat.isFile()) return target.toLowerCase().endsWith(".one") ? [target] : [];
  const out: string[] = [];
  for (const entry of await fs.readdir(target, { withFileTypes: true })) {
    if (entry.name.startsWith("._")) continue; // macOS metadata files
    const full = path.join(target, entry.name);
    if (entry.isDirectory()) out.push(...(await collectOneFiles(full)));
    else if (entry.name.toLowerCase().endsWith(".one")) out.push(full);
  }
  return out.sort();
}

export { OneStoreError };
