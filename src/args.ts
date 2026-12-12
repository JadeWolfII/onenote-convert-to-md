// CLI argument parsing — kept separate from cli.ts so it is unit-testable
// (cli.ts runs main() on import).
//
// Both `--flag value` and `--flag=value` forms are accepted. Path-valued
// options (`--out`, `--config`) expand a leading `~` to the user's home
// directory, so `--config="~/onenote-convert-md.json"` works even though the
// shell does not expand `~` inside quotes.

import os from "node:os";
import path from "node:path";

export interface Args {
  command: "list" | "export" | "convert" | "local";
  notebook?: string;
  /** Local convert: stored OneNote page HTML file to convert (from `--source`). */
  source?: string;
  /** Local import: .mht/.mhtml file or directory (positional arg of `local`). */
  path?: string;
  out?: string;
  clientId?: string;
  all?: boolean;
  config?: string;
  dryRun?: boolean;
  onConflict?: string;
  /** Comma-separated section names/ids (from `--sections a,b,c`). */
  sections?: string;
  frontmatter?: boolean;
  linkStyle?: string;
  highlightStyle?: string;
  codeLanguageDetection?: string;
  codeLanguageConfidence?: string;
  /** Comma-separated languages never tagged (from `--code-language-exclude a,b`). */
  codeLanguageExclude?: string;
  /** Debug mode: save raw OneNote HTML per page to `_source/`. */
  debugSource?: boolean;
  /** Convert: download img/attachment resources into _images/_attachments (from `--download-resources` / `--no-download-resources`). */
  downloadResources?: boolean;
  /** Refine sql fences to sub-dialect tags (from `--sql-dialects`). */
  sqlDialects?: boolean;
  help?: boolean;
}

/** Expands a leading `~` or `~/…` to the user's home directory. */
export function expandHome(p: string): string {
  if (p === "~") return os.homedir();
  if (p.startsWith("~/") || p.startsWith("~\\")) return path.join(os.homedir(), p.slice(2));
  return p;
}

export function parseArgs(argv: string[]): Args {
  let command: "list" | "export" | "convert" | "local" = "export";
  const rest = [...argv];
  if (rest[0] === "list" || rest[0] === "export" || rest[0] === "convert" || rest[0] === "local") {
    command = rest.shift() as "list" | "export" | "convert" | "local";
  }
  const args: Args = { command };
  // `local <path>` takes a positional file/directory argument
  if (command === "local" && rest[0] !== undefined && !rest[0].startsWith("-")) {
    args.path = expandHome(rest.shift()!);
  }
  for (let i = 0; i < rest.length; i++) {
    let arg = rest[i];
    let inlineValue: string | undefined;
    if (arg.startsWith("-")) {
      const eq = arg.indexOf("=");
      if (eq !== -1) {
        inlineValue = arg.slice(eq + 1);
        arg = arg.slice(0, eq);
      }
    }
    const next = () => {
      if (inlineValue !== undefined) return inlineValue;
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
        args.out = expandHome(next());
        break;
      case "--source":
        args.source = expandHome(next());
        break;
      case "--client-id":
        args.clientId = next();
        break;
      case "--all":
        args.all = true;
        break;
      case "--dry-run":
        args.dryRun = true;
        break;
      case "--on-conflict":
        args.onConflict = next();
        break;
      case "--sections":
        args.sections = next();
        break;
      case "--frontmatter":
        args.frontmatter = true;
        break;
      case "--no-frontmatter":
        args.frontmatter = false;
        break;
      case "--link-style":
        args.linkStyle = next();
        break;
      case "--highlight-style":
        args.highlightStyle = next();
        break;
      case "--code-language-detection":
        args.codeLanguageDetection = next();
        break;
      case "--code-language-confidence":
        args.codeLanguageConfidence = next();
        break;
      case "--code-language-exclude":
        args.codeLanguageExclude = next();
        break;
      case "--debug-source":
        args.debugSource = true;
        break;
      case "--download-resources":
        args.downloadResources = true;
        break;
      case "--no-download-resources":
        args.downloadResources = false;
        break;
      case "--sql-dialects":
        args.sqlDialects = true;
        break;
      case "--no-sql-dialects":
        args.sqlDialects = false;
        break;
      case "--config":
        args.config = expandHome(next());
        break;
      case "-h":
      case "--help":
        args.help = true;
        break;
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return args;
}
