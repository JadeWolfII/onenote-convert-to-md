// Settings file support.
//
// Options can live in a JSON settings file — `.onenote-convert-md.json` in the
// working directory by default, or the path given via `--config <path>` —
// instead of long CLI flag lists. Precedence: CLI flags > settings file >
// built-in defaults.

import fs from "node:fs/promises";

export const DEFAULT_CONFIG_PATH = ".onenote-convert-md.json";

export interface ConfigFile {
  /** Notebook name or id to export. */
  notebook?: string;
  /** Output directory. */
  outDir?: string;
  /** Entra app registration client id. */
  clientId?: string;
  /** Section ids or display names to include. */
  sections?: string[];
  /** Emit YAML frontmatter per page (default: true). */
  frontmatter?: boolean;
  /** Internal page link style: "relative" (default) or "wikilinks". */
  linkStyle?: "relative" | "wikilinks";
  /**
   * How to render OneNote highlights: "mark" (default) uses `==text==`;
   * "color" keeps the highlight color as `<mark style="background-color:…">`.
   */
  highlightStyle?: "mark" | "color";
  /** Conflict policy for existing output files (default: "skip"). */
  onConflict?: "skip" | "overwrite" | "rename";
  /** Report what would be exported without writing anything (default: false). */
  dryRun?: boolean;
  /** Export all notebooks (batch) instead of one (default: false). */
  all?: boolean;
  /** Use the note (page) name as the page's H1 title (default: true). */
  noteNameAsTitle?: boolean;
  /**
   * On re-export over an existing file, keep its YAML frontmatter properties
   * (default: true).
   */
  importYamlProperties?: boolean;
}

const STRING_KEYS = ["notebook", "outDir", "clientId"] as const;
const BOOLEAN_KEYS = ["frontmatter", "dryRun", "all", "noteNameAsTitle", "importYamlProperties"] as const;
const ENUMS: Record<string, readonly string[]> = {
  linkStyle: ["relative", "wikilinks"],
  highlightStyle: ["mark", "color"],
  onConflict: ["skip", "overwrite", "rename"],
};

export interface LoadedConfig {
  config: ConfigFile;
  /** Non-fatal problems: unknown keys or wrong-typed values (ignored). */
  warnings: string[];
}

/**
 * Reads and validates a settings file. A missing default-path file is not an
 * error (empty config); a missing explicitly-given file, invalid JSON or a
 * non-object root is.
 */
export async function loadConfigFile(
  path: string = DEFAULT_CONFIG_PATH,
  explicit = false,
): Promise<LoadedConfig> {
  let raw: string;
  try {
    raw = await fs.readFile(path, "utf8");
  } catch (err) {
    if (!explicit && (err as NodeJS.ErrnoException).code === "ENOENT") {
      return { config: {}, warnings: [] };
    }
    throw new Error(`Cannot read config file ${path}: ${(err as Error).message}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid JSON in config file ${path}: ${(err as Error).message}`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`Config file ${path} must contain a JSON object.`);
  }
  const config: ConfigFile = {};
  const warnings: string[] = [];
  const obj = parsed as Record<string, unknown>;
  for (const [key, value] of Object.entries(obj)) {
    if (STRING_KEYS.includes(key as (typeof STRING_KEYS)[number])) {
      if (typeof value !== "string") {
        warnings.push(`"${key}" must be a string — ignored`);
        continue;
      }
      (config as Record<string, unknown>)[key] = value;
    } else if (BOOLEAN_KEYS.includes(key as (typeof BOOLEAN_KEYS)[number])) {
      if (typeof value !== "boolean") {
        warnings.push(`"${key}" must be a boolean — ignored`);
        continue;
      }
      (config as Record<string, unknown>)[key] = value;
    } else if (key === "sections") {
      if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) {
        warnings.push(`"sections" must be an array of strings — ignored`);
        continue;
      }
      config.sections = value;
    } else if (key in ENUMS) {
      if (typeof value !== "string" || !ENUMS[key].includes(value)) {
        warnings.push(`"${key}" must be one of ${ENUMS[key].join(" | ")} — ignored`);
        continue;
      }
      (config as Record<string, unknown>)[key] = value;
    } else {
      warnings.push(`unknown setting "${key}" — ignored`);
    }
  }
  return { config, warnings };
}
