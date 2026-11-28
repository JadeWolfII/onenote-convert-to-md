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

const USAGE = `Usage:
  onenote-convert-to-md list
  onenote-convert-to-md export --notebook <name|id> [--out <dir>]
  onenote-convert-to-md --notebook <name|id> [--out <dir>]   (shorthand for export)

Options:
  --notebook, -n   Notebook name or id to export (required for export)
  --out, -o        Output directory (default: ./onenote-export)
  --client-id      Entra app registration client id (or set ONENOTE_CLIENT_ID)
  -h, --help       Show this help

Setup: see docs/setup_entra_app.md for how to create the app registration.`;

interface Args {
  command: "list" | "export";
  notebook?: string;
  out: string;
  clientId?: string;
}

function parseArgs(argv: string[]): Args {
  let command: "list" | "export" = "export";
  const rest = [...argv];
  if (rest[0] === "list" || rest[0] === "export") {
    command = rest.shift() as "list" | "export";
  }
  const args: Args = { command, out: "./onenote-export" };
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
  const clientId = args.clientId ?? process.env.ONENOTE_CLIENT_ID;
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

  if (!args.notebook) {
    throw new Error("Missing --notebook <name|id>.");
  }
  const result = await exportNotebook(client, {
    notebook: args.notebook,
    outDir: args.out,
    log: (m) => console.log(m),
  });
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
