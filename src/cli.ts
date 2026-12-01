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
import { exportNotebook } from "./export.ts";
import { loadConfigFile, DEFAULT_CONFIG_PATH } from "./config.ts";

const USAGE = `Usage:
  onenote-convert-to-md list
  onenote-convert-to-md export --notebook <name|id> [--out <dir>]
  onenote-convert-to-md --notebook <name|id> [--out <dir>]   (shorthand for export)

Options:
  --notebook, -n   Notebook name or id to export (required unless --all)
  --out, -o        Output directory (default: ./onenote-export)
  --client-id      Entra app registration client id (or set ONENOTE_CLIENT_ID)
  --all            Export all notebooks (batch)
  --config         Settings file path (default: ${DEFAULT_CONFIG_PATH} in the cwd, if present)
  -h, --help       Show this help

Settings file (JSON) — see onenote-convert-md.example.json; CLI flags override
it, built-in defaults apply last. Recognized keys:
  notebook, outDir, clientId, all, sections, frontmatter, importYamlProperties,
  noteNameAsTitle, linkStyle ("relative" | "wikilinks"),
  highlightStyle ("mark" | "color"), onConflict ("skip" | "overwrite" | "rename"),
  dryRun

Setup: see docs/setup_entra_app.md for how to create the app registration.`;

interface Args {
  command: "list" | "export";
  notebook?: string;
  out?: string;
  clientId?: string;
  all?: boolean;
  config?: string;
}

function parseArgs(argv: string[]): Args {
  let command: "list" | "export" = "export";
  const rest = [...argv];
  if (rest[0] === "list" || rest[0] === "export") {
    command = rest.shift() as "list" | "export";
  }
  const args: Args = { command };
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    const next = () => {
      const value = rest[++i];
      if (value === undefined) throw new Error(`Missing value for ${arg}`);
      return value;
    };
    switch (arg) {
      case "--notebook":
      case "-n":
        args.notebook = next();
        break;
      case "--out":
      case "-o":
        args.out = next();
        break;
      case "--client-id":
        args.clientId = next();
        break;
      case "--all":
        args.all = true;
        break;
      case "--config":
        args.config = next();
        break;
      case "-h":
      case "--help":
        console.log(USAGE);
        process.exit(0);
        break;
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return args;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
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

  const exportOpts = {
    outDir: out,
    sections: config.sections,
    frontmatter: config.frontmatter,
    linkStyle: config.linkStyle,
    highlightStyle: config.highlightStyle,
    noteNameAsTitle: config.noteNameAsTitle,
    importYamlProperties: config.importYamlProperties,
    log: (m: string) => console.log(m),
  };

  if (args.all || config.all) {
    // Batch: export every notebook into <out>/<notebook>/, sequentially.
    const notebooks = await client.listNotebooks();
    if (notebooks.length === 0) {
      console.log("No OneNote notebooks found.");
      return;
    }
    let pages = 0, images = 0, attachments = 0, errors = 0;
    for (const nb of notebooks) {
      console.log(`\n=== ${nb.displayName} ===`);
      const r = await exportNotebook(client, { ...exportOpts, notebook: nb.id });
      pages += r.pages; images += r.images; attachments += r.attachments; errors += r.errors;
    }
    console.log(
      `\nDone: ${notebooks.length} notebook(s), ${pages} page(s), ${images} image(s), ` +
        `${attachments} attachment(s)` +
        (errors ? `, ${errors} page(s) FAILED (see warnings)` : "") +
        ` → ${out}`,
    );
    return;
  }

  if (!notebook) {
    throw new Error("Missing --notebook <name|id> (or \"notebook\" in the settings file, or --all).");
  }
  const result = await exportNotebook(client, { ...exportOpts, notebook });
  console.log(
    `Done: ${result.pages} page(s), ${result.images} image(s), ` +
      `${result.attachments} attachment(s)` +
      (result.errors ? `, ${result.errors} page(s) FAILED (see warnings)` : "") +
      ` → ${result.notebookDir}`,
  );
}

main().catch((err: unknown) => {
  console.error(`Error: ${(err as Error).message}`);
  process.exit(1);
});
