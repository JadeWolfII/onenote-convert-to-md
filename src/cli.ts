#!/usr/bin/env node
// CLI entry.
//
//   onenote-convert-to-md list
//   onenote-convert-to-md export --notebook <name|id> --out <dir>
//   onenote-convert-to-md convert --source <file.html> [--out <file.md|dir>]
//   onenote-convert-to-md local <file.mht|file.one|file.onepkg|dir> [--out <dir>]
//   onenote-convert-to-md --notebook <name|id> --out <dir>   (export is the default)
//
// The Entra app registration client id comes from --client-id or the
// ONENOTE_CLIENT_ID environment variable (see docs/setup_entra_app.md).
// The "convert" and "local" commands need no client id (local works fully
// offline; convert signs in only when the stored HTML references Graph
// resource URLs and a client id is set).

import fs from "node:fs/promises";
import path from "node:path";
import { getAccessToken } from "./graph/auth.ts";
import { GraphClient } from "./graph/client.ts";
import { assertPublicHttpUrl, isGraphResourceUrl } from "./resource-url.ts";
import { exportNotebook, exportNotebooks } from "./export.ts";
import { convertSourceHtml, resolveConvertOutFile } from "./local-convert.ts";
import { collectMhtFiles, convertMhtFile } from "./local/mht.ts";
import { collectOneFiles, convertOneFile } from "./local/one.ts";
import { collectOnepkgFiles, convertOnepkgFile } from "./local/onepkg.ts";
import { loadConfigFile, DEFAULT_CONFIG_PATH } from "./config.ts";
import { CODE_LANGUAGE_SCOPES } from "./code-lang.ts";
import { parseArgs } from "./args.ts";

const USAGE = `Usage:
  onenote-convert-to-md list
  onenote-convert-to-md export --notebook <name|id> [--out <dir>]
  onenote-convert-to-md convert --source <file.html> [--out <file.md|dir>]
  onenote-convert-to-md local <file.mht|file.one|file.onepkg|dir> [--out <dir>]
  onenote-convert-to-md --notebook <name|id> [--out <dir>]   (shorthand for export)

Options (both "--flag value" and "--flag=value" forms work):
  --notebook, -n   Notebook name or id to export (required unless --all)
  --source         Stored OneNote page HTML file to convert (convert command,
                   required; e.g. a _source/<page>.html saved with --debug-source)
  (positional)     local command: .mht/.mhtml/.one/.onepkg file or a directory with them
                   (required) — converted offline into <out>/<fileBase>/
  --out, -o        Output directory (default: ./onenote-export; leading ~ expanded).
                   For convert: a .md file path or a directory; default is
                   <sourceDir>/<sourceBase>.md next to the source file
  --client-id      Entra app registration client id (or set ONENOTE_CLIENT_ID)
  --all            Export all notebooks (batch)
  --config         Settings file path (default: ${DEFAULT_CONFIG_PATH} in the cwd, if present; leading ~ expanded)
  --dry-run        Report what would be exported (manifest + diff vs history), write nothing
  --on-conflict    Policy for existing output files: skip (default) | overwrite | rename | update
                   (update = overwrite only when the source is newer than the existing file, cp -u)
  --sections       Comma-separated section names/ids to export (default: all)
  --frontmatter / --no-frontmatter   YAML frontmatter per page (default: on)
  --link-style     relative (default) | wikilinks — internal page link style
  --highlight-style  mark (default) | color — how highlights are rendered
  --code-language-detection  marked (default) | thorough | aggressive (experimental) | off — tag code with the detected language (marked: marked code fences only; thorough: marked code + whole plain-text segments)
  --code-language-confidence 0–1 (default 0.2) — minimum confidence for a language tag
  --code-language-exclude    comma-separated languages never tagged (default: markdown)
  --sql-dialects / --no-sql-dialects   refine sql fences to plsql/tsql/… (default: off — plain sql)
  --debug-source   also save each page's raw OneNote HTML to <pageDir>/_source/<page>.html
  --download-resources / --no-download-resources   download img/attachment
                   resources with an http(s) src/href into _images/ and
                   _attachments/ and rewrite the links (default: on; export:
                   Graph URLs via the signed-in client; convert: Graph URLs
                   need a client id, internet URLs download directly;
                   onenote: and other non-http refs are kept as-is)
  -h, --help       Show this help

The "convert" command converts ONE stored source file; internal onenote:
links stay as-is and it reuses the --frontmatter, --highlight-style,
--code-language-* and --on-conflict options. Resource downloads are on by
default (--no-download-resources to keep original src/href).

The "local" command converts locally saved OneNote web archives
(.mht/.mhtml, e.g. "Save As → Web archive" or a backup) with NO sign-in:
each file becomes <out>/<fileBase>/ with one .md per OneNote page and the
embedded images in _images/. .one section files (MS-ONESTORE revision
stores, e.g. the automatic-backup folder) are parsed directly and become
<out>/<sectionBase>/ with one .md per page plus _images/_attachments.
.onepkg packages (cabinet of .one files, "Save As -> Package") are unpacked
in memory (stored/MSZIP/LZX) and become <out>/<packageBase>/<sectionBase>/.
It reuses the --frontmatter, --highlight-style, --code-language-* and
--on-conflict options. See docs/local_files.md.

Settings file (JSON) — see onenote-convert-md.example.json; CLI flags override
it, built-in defaults apply last. Keys are grouped by category (the old flat
form still works; "debugSource" warns to use debug.saveSourceHtmlFiles):
  "auth":    clientId
  "export":  notebook, outDir, all, sections (string[]),
             onConflict ("skip" | "overwrite" | "rename" | "update"; update = overwrite only when the source file is newer), dryRun
  "format":  frontmatter, noteNameAsTitle, importYamlProperties,
             linkStyle ("relative" | "wikilinks"), highlightStyle ("mark" | "color"),
             codeLanguageDetection ("thorough" | "marked" | "aggressive" (experimental) | "off"),
             codeLanguageConfidence (0–1), codeLanguageExclude (string[]),
             sqlDialects (boolean — sub-dialect tags for sql; default off)
  "debug":   saveSourceHtmlFiles (true/false or 1/0 — also saves raw page HTML)
  "convert": outToSourceParent (boolean — write the .md into the parent folder
             of the source file's folder), downloadResources (boolean —
             download img/attachment http(s) resources into _images/_attachments,
             default true)

Setup: see docs/setup_entra_app.md for how to create the app registration.`;

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(USAGE);
    return;
  }
  const { config, warnings } = await loadConfigFile(args.config, args.config !== undefined);
  for (const w of warnings) console.log(`warning: ${args.config ?? DEFAULT_CONFIG_PATH}: ${w}`);
  // an empty clientId in the settings file (e.g. copied from the example) counts as unset
  const clientId = args.clientId ?? (config.clientId || undefined) ?? process.env.ONENOTE_CLIENT_ID;
  const out = args.out ?? config.outDir ?? "./onenote-export";
  const notebook = args.notebook ?? config.notebook;
  // The convert and local commands work offline from stored files — no client id.
  if (args.command !== "convert" && args.command !== "local" && !clientId) {
    throw new Error(
      "Missing client id: pass --client-id or set ONENOTE_CLIENT_ID " +
        "(see docs/setup_entra_app.md for how to create the app registration).",
    );
  }

  const client = new GraphClient(
    () =>
      // clientId is guaranteed set here: the check above throws for every
      // command except "convert", which never uses the client.
      getAccessToken(clientId as string, (info) => {
        console.log(
          info.message ??
            `To sign in, open ${info.verificationUri} and enter code ${info.userCode}`,
        );
      }),
    {
      onRetry: ({ attempt, status, waitMs }) =>
        console.log(`Graph ${status} — retry ${attempt} in ${(waitMs / 1000).toFixed(1)}s…`),
    },
  );

  if (args.command === "list") {
    const notebooks = await client.listNotebooks();
    if (notebooks.length === 0) {
      console.log("No OneNote notebooks found.");
      return;
    }
    for (const nb of notebooks) {
      console.log(`${nb.displayName}\t${nb.id}`);
    }
    return;
  }

  const enumArg = <T extends string>(
    value: string | undefined,
    allowed: readonly T[],
    name: string,
  ): T | undefined => {
    if (value !== undefined && !allowed.includes(value as T)) {
      throw new Error(`Invalid ${name} "${value}": expected ${allowed.join(" | ")}`);
    }
    return value as T | undefined;
  };
  const onConflict = enumArg(args.onConflict ?? config.onConflict, ["skip", "overwrite", "rename", "update"], "--on-conflict");
  const linkStyle = enumArg(args.linkStyle ?? config.linkStyle, ["relative", "wikilinks"], "--link-style");
  const highlightStyle = enumArg(args.highlightStyle ?? config.highlightStyle, ["mark", "color"], "--highlight-style");
  const codeLanguageDetection = enumArg(
    args.codeLanguageDetection ?? config.codeLanguageDetection,
    CODE_LANGUAGE_SCOPES,
    "--code-language-detection",
  );
  const confRaw = args.codeLanguageConfidence ?? config.codeLanguageConfidence?.toString();
  let codeLanguageConfidence: number | undefined;
  if (confRaw !== undefined) {
    codeLanguageConfidence = Number(confRaw);
    if (!Number.isFinite(codeLanguageConfidence) || codeLanguageConfidence < 0 || codeLanguageConfidence > 1) {
      throw new Error(`Invalid --code-language-confidence "${confRaw}": expected a number between 0 and 1`);
    }
  }
  const codeLanguageExclude =
    args.codeLanguageExclude?.split(",").map((s) => s.trim()).filter(Boolean) ?? config.codeLanguageExclude;
  const sections = args.sections?.split(",").map((s) => s.trim()).filter(Boolean) ?? config.sections;
  const frontmatter = args.frontmatter ?? config.frontmatter;
  const dryRun = args.dryRun ?? config.dryRun ?? false;
  const debugSource = args.debugSource ?? config.debugSource ?? false;
  const sqlDialects = args.sqlDialects ?? config.sqlDialects;

  if (args.command === "local") {
    if (!args.path) {
      throw new Error("Missing path: usage: onenote-convert-to-md local <file.mht|file.one|file.onepkg|dir> [--out <dir>]");
    }
    // a single-file path may be either type — a collector throws on the other
    // type, so collect each defensively
    const collectSafely = async (fn: (t: string) => Promise<string[]>) => {
      try {
        return await fn(args.path!);
      } catch {
        return [] as string[];
      }
    };
    const mhtFiles = await collectSafely(collectMhtFiles);
    const oneFiles = await collectSafely(collectOneFiles);
    const onepkgFiles = await collectSafely(collectOnepkgFiles);
    if (mhtFiles.length === 0 && oneFiles.length === 0 && onepkgFiles.length === 0) {
      console.log(`No .mht/.mhtml/.one/.onepkg files found in ${args.path}.`);
      return;
    }
    let totalPages = 0;
    let totalImages = 0;
    let totalAttachments = 0;
    let totalSkipped = 0;
    for (const file of mhtFiles) {
      const result = await convertMhtFile(file, {
        outDir: out,
        defaultTitle: path.basename(file, path.extname(file)),
        frontmatter,
        highlightStyle,
        codeLanguageDetection,
        codeLanguageConfidence,
        codeLanguageExclude,
        sqlDialects,
        onConflict: onConflict ?? "skip",
        log: (m) => console.log(m),
      });
      totalPages += result.pages;
      totalImages += result.images;
      totalAttachments += result.attachments;
      totalSkipped += result.skipped;
    }
    for (const file of oneFiles) {
      try {
        const result = await convertOneFile(file, {
          outDir: out,
          frontmatter,
          onConflict: onConflict ?? "skip",
          log: (m) => console.log(m),
        });
        totalPages += result.pages;
        totalImages += result.images;
        totalAttachments += result.attachments;
        totalSkipped += result.skipped;
      } catch (e) {
        console.log(`error: ${path.basename(file)}: ${(e as Error).message}`);
      }
    }
    for (const file of onepkgFiles) {
      try {
        const result = await convertOnepkgFile(file, {
          outDir: out,
          frontmatter,
          onConflict: onConflict ?? "skip",
          log: (m) => console.log(m),
        });
        totalPages += result.pages;
        totalImages += result.images;
        totalAttachments += result.attachments;
        totalSkipped += result.skipped;
      } catch (e) {
        console.log(`error: ${path.basename(file)}: ${(e as Error).message}`);
      }
    }
    console.log(
      `Done: ${mhtFiles.length + oneFiles.length + onepkgFiles.length} file(s), ${totalPages} page(s), ${totalImages} image(s), ` +
        `${totalAttachments} attachment(s)` +
        (totalSkipped ? `, ${totalSkipped} skipped (exist)` : "") +
        ` → ${out}`,
    );
    return;
  }

  if (args.command === "convert") {
    if (!args.source) {
      throw new Error("Missing --source <file.html> for the convert command.");
    }
    const srcFile = args.source;
    const base = path.basename(srcFile, path.extname(srcFile));
    const html = await fs.readFile(srcFile, "utf8");
    // --out is a .md file or a directory; then the outToSourceParent toggle,
    // then outDir from the settings file; default: next to the source file.
    const outFile = resolveConvertOutFile(srcFile, args.out ?? (config.outToSourceParent ? undefined : config.outDir), config.outToSourceParent ?? false);
    const downloadResources = args.downloadResources ?? config.downloadResources ?? true;
    // Resource fetcher for convert: plain internet URLs are fetched directly;
    // Graph resource URLs go through the authenticated client and need a
    // client id — without one the download fails with a warning and the
    // original src/href is kept. Non-http(s) references never reach it.
    const fetchResource = async (url: string): Promise<{ data: Buffer; contentType: string | null }> => {
      if (/^https?:\/\//i.test(url)) {
        if (isGraphResourceUrl(url)) {
          if (!clientId) {
            throw new Error("Graph resource URL — pass --client-id or set ONENOTE_CLIENT_ID to download it");
          }
          return client.fetchResource(url);
        }
        assertPublicHttpUrl(url); // resource URLs from note content: public hosts only
        const res = await fetch(url);
        if (!res.ok) throw new Error(`download failed: ${res.status} ${res.statusText}`);
        return { data: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get("content-type") };
      }
      throw new Error(`cannot download non-http(s) reference: ${url}`);
    };
    const md = await convertSourceHtml(html, {
      title: base,
      pageDir: path.dirname(outFile),
      pageBase: path.basename(outFile, path.extname(outFile)),
      fetchResource,
      downloadResources,
      onConflict: onConflict ?? "skip",
      frontmatter,
      highlightStyle,
      codeLanguageDetection,
      codeLanguageConfidence,
      codeLanguageExclude,
      sqlDialects,
      log: (m) => console.log(m),
    });
    await fs.mkdir(path.dirname(outFile), { recursive: true });
    await fs.writeFile(outFile, md + "\n", "utf8");
    console.log(`Done: converted ${srcFile} → ${outFile}`);
    return;
  }

  const exportOpts = {
    outDir: out,
    sections,
    frontmatter,
    linkStyle,
    highlightStyle,
    noteNameAsTitle: config.noteNameAsTitle,
    importYamlProperties: config.importYamlProperties,
    onConflict,
    dryRun,
    downloadResources: args.downloadResources ?? config.downloadResources ?? true,
    codeLanguageDetection,
    codeLanguageConfidence,
    codeLanguageExclude,
    sqlDialects,
    debugSource,
    log: (m: string) => console.log(m),
  };

  const report = (r: Awaited<ReturnType<typeof exportNotebook>>): void => {
    if (r.manifest) {
      for (const m of r.manifest) console.log(`would export ${m.kind}: ${m.file}`);
    }
    if (r.diff) {
      console.log(
        `diff: ${r.diff.added.length} added, ${r.diff.changed.length} changed, ` +
          `${r.diff.unchanged} unchanged, ${r.diff.removed.length} removed`,
      );
    }
  };

  if (args.all || config.all) {
    // Batch: export every notebook into <out>/<notebook>/, sequentially.
    const notebooks = await client.listNotebooks();
    if (notebooks.length === 0) {
      console.log("No OneNote notebooks found.");
      return;
    }
    const batch = await exportNotebooks(client, {
      ...exportOpts,
      notebooks: notebooks.map((n) => n.id),
      onProgress: ({ notebook, phase, result }) => {
        if (phase === "start") console.log(`\n=== ${notebook} ===`);
        else if (result) report(result);
      },
    });
    console.log(
      `\nDone: ${batch.results.length} notebook(s), ${batch.totalPages} page(s), ` +
        `${batch.totalImages} image(s), ${batch.totalAttachments} attachment(s)` +
        (batch.totalSkipped ? `, ${batch.totalSkipped} skipped (exist)` : "") +
        (batch.totalErrors ? `, ${batch.totalErrors} page(s) FAILED (see warnings)` : "") +
        ` → ${out}`,
    );
    return;
  }

  if (!notebook) {
    throw new Error("Missing --notebook <name|id> (or \"notebook\" in the settings file, or --all).");
  }
  const result = await exportNotebook(client, { ...exportOpts, notebook });
  report(result);
  console.log(
    `Done: ${result.pages} page(s), ${result.images} image(s), ` +
      `${result.attachments} attachment(s)` +
      (result.skipped ? `, ${result.skipped} skipped (exist)` : "") +
      (result.errors ? `, ${result.errors} page(s) FAILED (see warnings)` : "") +
      ` → ${result.notebookDir}`,
  );
}

main().catch((err: unknown) => {
  console.error(`Error: ${(err as Error).message}`);
  process.exit(1);
});
