#!/usr/bin/env node
// CLI entry.
//
//   onenote-convert-to-md list
//   onenote-convert-to-md export --notebook <name|id> --out <dir>
//   onenote-convert-to-md --notebook <name|id> --out <dir>   (export is the default)
//
// The Entra app registration client id comes from --client-id or the
// ONENOTE_CLIENT_ID environment variable (see docs/setup_entra_app.md).

import { getAccessToken } from "./graph/auth.ts";
import { GraphClient } from "./graph/client.ts";
import { exportNotebook, exportNotebooks } from "./export.ts";
import { loadConfigFile, DEFAULT_CONFIG_PATH } from "./config.ts";
import { parseArgs } from "./args.ts";

const USAGE = `Usage:
  onenote-convert-to-md list
  onenote-convert-to-md export --notebook <name|id> [--out <dir>]
  onenote-convert-to-md --notebook <name|id> [--out <dir>]   (shorthand for export)

Options (both "--flag value" and "--flag=value" forms work):
  --notebook, -n   Notebook name or id to export (required unless --all)
  --out, -o        Output directory (default: ./onenote-export; leading ~ expanded)
  --client-id      Entra app registration client id (or set ONENOTE_CLIENT_ID)
  --all            Export all notebooks (batch)
  --config         Settings file path (default: ${DEFAULT_CONFIG_PATH} in the cwd, if present; leading ~ expanded)
  --dry-run        Report what would be exported (manifest + diff vs history), write nothing
  --on-conflict    Policy for existing output files: skip (default) | overwrite | rename
  --sections       Comma-separated section names/ids to export (default: all)
  --frontmatter / --no-frontmatter   YAML frontmatter per page (default: on)
  --link-style     relative (default) | wikilinks — internal page link style
  --highlight-style  mark (default) | color — how highlights are rendered
  -h, --help       Show this help

Settings file (JSON) — see onenote-convert-md.example.json; CLI flags override
it, built-in defaults apply last. Recognized keys:
  notebook, outDir, clientId, all, sections, frontmatter, importYamlProperties,
  noteNameAsTitle, linkStyle ("relative" | "wikilinks"),
  highlightStyle ("mark" | "color"), onConflict ("skip" | "overwrite" | "rename"),
  dryRun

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
  if (!clientId) {
    throw new Error(
      "Missing client id: pass --client-id or set ONENOTE_CLIENT_ID " +
        "(see docs/setup_entra_app.md for how to create the app registration).",
    );
  }

  const client = new GraphClient(
    () =>
      getAccessToken(clientId, (info) => {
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
  const onConflict = enumArg(args.onConflict ?? config.onConflict, ["skip", "overwrite", "rename"], "--on-conflict");
  const linkStyle = enumArg(args.linkStyle ?? config.linkStyle, ["relative", "wikilinks"], "--link-style");
  const highlightStyle = enumArg(args.highlightStyle ?? config.highlightStyle, ["mark", "color"], "--highlight-style");
  const sections = args.sections?.split(",").map((s) => s.trim()).filter(Boolean) ?? config.sections;
  const frontmatter = args.frontmatter ?? config.frontmatter;
  const dryRun = args.dryRun ?? config.dryRun ?? false;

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
