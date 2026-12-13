// `.onepkg` package import for the `local` command: a .onepkg file is a
// Microsoft Cabinet (.cab) whose entries are the notebook's `.one` section
// files (plus usually an `.onetoc2`). The cabinet is unpacked in memory
// (stored / MSZIP / LZX compression, see cab.ts + lzx.ts) and each contained
// `.one` is converted exactly like a loose section file, into
// <outDir>/<packageBase>/<sectionBase>/<page>.md.

import * as fs from "node:fs/promises";
import * as path from "node:path";
import { CabError, extractCab, listCabEntries } from "./cab.ts";
import { convertOneData, type LocalOneOptions, type LocalOneResult } from "./one.ts";

export interface LocalOnepkgResult {
  dir: string;
  files: number;
  pages: number;
  images: number;
  attachments: number;
  skipped: number;
}

/**
 * Converts one `.onepkg` package into <outDir>/<packageBase>/<section>/...
 * Non-`.one` entries (e.g. `.onetoc2`) are ignored.
 */
export async function convertOnepkgFile(onepkgFile: string, opts: LocalOneOptions): Promise<LocalOnepkgResult> {
  const log = opts.log ?? (() => {});
  const buf = await fs.readFile(onepkgFile);
  let entries;
  try {
    entries = extractCab(buf);
  } catch (e) {
    if (e instanceof CabError) throw new Error(`${path.basename(onepkgFile)}: ${e.message}`);
    throw e;
  }
  const oneEntries = entries.filter((e) => e.name.toLowerCase().endsWith(".one"));
  if (oneEntries.length === 0) {
    throw new Error(`${path.basename(onepkgFile)}: no .one section files inside the package`);
  }
  const pkgBase = path.basename(onepkgFile, path.extname(onepkgFile));
  const sourceMtime = (await fs.stat(onepkgFile)).mtimeMs;
  const dir = path.join(opts.outDir, pkgBase);
  const total: LocalOnepkgResult = { dir, files: 0, pages: 0, images: 0, attachments: 0, skipped: 0 };
  for (const entry of oneEntries) {
    const sectionBase = path.basename(entry.name, path.extname(entry.name));
    log(`unpacking: ${entry.name} (${entry.size} bytes)`);
    const result = await convertOneData(sectionBase, entry.data, { ...opts, outDir: dir, sourceMtime });
    total.files++;
    total.pages += result.pages;
    total.images += result.images;
    total.attachments += result.attachments;
    total.skipped += result.skipped;
  }
  return total;
}

/** Collects `.onepkg` package files from a file or directory (recursive). */
export async function collectOnepkgFiles(target: string): Promise<string[]> {
  const stat = await fs.stat(target).catch(() => null);
  if (!stat) return [];
  if (stat.isFile()) return target.toLowerCase().endsWith(".onepkg") ? [target] : [];
  const out: string[] = [];
  for (const entry of await fs.readdir(target, { withFileTypes: true })) {
    if (entry.name.startsWith("._")) continue; // macOS metadata files
    const full = path.join(target, entry.name);
    if (entry.isDirectory()) out.push(...(await collectOnepkgFiles(full)));
    else if (entry.name.toLowerCase().endsWith(".onepkg")) out.push(full);
  }
  return out.sort();
}

/** Lists the entries of a `.onepkg` without decompressing (header parse only). */
export function listOnepkgEntries(onepkgFile: string): Promise<{ name: string; size: number }[]> {
  return fs.readFile(onepkgFile).then((buf) => listCabEntries(buf));
}

export { CabError };
