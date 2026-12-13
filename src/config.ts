// Settings file support.
//
// Options can live in a JSON settings file — `.onenote-convert-md.json` in the
// working directory by default, or the path given via `--config <path>` —
// instead of long CLI flag lists. Precedence: CLI flags > settings file >
// built-in defaults.
//
// The file is organized into category groups (see GROUPS below):
//
//   {
//     "auth":    { "clientId": "…" },
//     "export":  { "notebook": "…", "all": false, "outDir": "./onenote-export",
//                  "sections": [], "onConflict": "skip", "dryRun": false },  // update = overwrite only when the source is newer
//     "format":  { "frontmatter": true, "noteNameAsTitle": true,
//                  "importYamlProperties": true, "linkStyle": "relative",
//                  "highlightStyle": "mark", "codeLanguageDetection": "marked",
//                  "codeLanguageConfidence": 0.2, "codeLanguageExclude": ["markdown"] },
//     "debug":   { "saveSourceHtmlFiles": false },
//     "convert": { "outToSourceParent": false, "downloadResources": true }
//   }
//
// The legacy flat form (keys at the top level) still works; the renamed
// `debugSource` key additionally warns to use `debug.saveSourceHtmlFiles`.
// Internally the config stays flat (ConfigFile below).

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
  onConflict?: "skip" | "overwrite" | "rename" | "update";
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
  /**
   * Tag code blocks with the detected programming language: "marked"
   * (default — only renderer-identified code blocks) | "thorough"
   * (additionally whole plain-text segments, each tested as one snippet) |
   * "aggressive" (experimental — also plain paragraphs split on blank
   * lines, use a higher codeLanguageConfidence) | "off".
   */
  codeLanguageDetection?: "thorough" | "marked" | "aggressive" | "off";
  /**
   * Minimum ML confidence (0–1) for a code block to get a language tag
   * (default: 0.2, calibrated for the detection model).
   */
  codeLanguageConfidence?: number;
  /**
   * Languages never tagged by code-language detection (model ids or fence
   * tags). Default ["markdown"] — the tool converts TO Markdown, so a
   * markdown tag is never useful; set [] to re-enable.
   */
  codeLanguageExclude?: string[];
  /**
   * Refine detected `sql` code fences to a sub-dialect tag (plsql/tsql/…)
   * (default: false — plain `sql`, which every renderer incl. Obsidian
   * highlights).
   */
  sqlDialects?: boolean;
  /**
   * Debug mode: write each page's raw OneNote HTML to
   * `<pageDir>/_source/<pageBase>.html` (default: false). Accepts true/false
   * or 1/0.
   */
  debugSource?: boolean;
  /**
   * "convert" command only: write the Markdown into the parent folder of the
   * source file's folder (e.g. next to `_source/`, where the original note's
   * .md belongs in a full export) instead of next to the source file or into
   * `outDir` (default: false). An explicit `--out` still wins.
   */
  outToSourceParent?: boolean;
  /**
   * "convert" command only: download img/attachment resources with an
   * http(s) src/href into `_images/` / `_attachments/` next to the output
   * .md and rewrite the links (default: true). Graph resource URLs need a
   * client id to sign in; plain internet URLs download without one.
   */
  downloadResources?: boolean;
}

const STRING_KEYS = ["notebook", "outDir", "clientId"] as const;
const BOOLEAN_KEYS = ["frontmatter", "dryRun", "all", "noteNameAsTitle", "importYamlProperties", "outToSourceParent", "sqlDialects", "downloadResources"] as const;
const ENUMS: Record<string, readonly string[]> = {
  linkStyle: ["relative", "wikilinks"],
  highlightStyle: ["mark", "color"],
  onConflict: ["skip", "overwrite", "rename", "update"],
  codeLanguageDetection: ["thorough", "marked", "aggressive", "off"],
};
/** Numeric keys validated to be a finite number (optionally range-checked below). */
const NUMBER_KEYS = ["codeLanguageConfidence"] as const;

/**
 * Settings-file groups: group name → file keys in that group. `fileKey` is
 * the name in the JSON file, `key` the internal (flat) ConfigFile field —
 * they differ only for the rename `saveSourceHtmlFiles` → `debugSource`.
 */
const GROUPS: Record<string, { fileKey: string; key: keyof ConfigFile }[]> = {
  auth: [{ fileKey: "clientId", key: "clientId" }],
  export: [
    { fileKey: "notebook", key: "notebook" },
    { fileKey: "all", key: "all" },
    { fileKey: "outDir", key: "outDir" },
    { fileKey: "sections", key: "sections" },
    { fileKey: "onConflict", key: "onConflict" },
    { fileKey: "dryRun", key: "dryRun" },
  ],
  format: [
    { fileKey: "frontmatter", key: "frontmatter" },
    { fileKey: "noteNameAsTitle", key: "noteNameAsTitle" },
    { fileKey: "importYamlProperties", key: "importYamlProperties" },
    { fileKey: "linkStyle", key: "linkStyle" },
    { fileKey: "highlightStyle", key: "highlightStyle" },
    { fileKey: "codeLanguageDetection", key: "codeLanguageDetection" },
    { fileKey: "codeLanguageConfidence", key: "codeLanguageConfidence" },
    { fileKey: "codeLanguageExclude", key: "codeLanguageExclude" },
    { fileKey: "sqlDialects", key: "sqlDialects" },
  ],
  debug: [{ fileKey: "saveSourceHtmlFiles", key: "debugSource" }],
  convert: [
    { fileKey: "outToSourceParent", key: "outToSourceParent" },
    { fileKey: "downloadResources", key: "downloadResources" },
  ],
};

/** File keys that used to be flat but were renamed into a group. */
const RENAMED_KEYS: Record<string, string> = {
  debugSource: '"debug": { "saveSourceHtmlFiles": … }',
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

  /** Validates one value and assigns it to the flat config; returns false when ignored. */
  const applyKey = (key: string, value: unknown, display: string): boolean => {
    if (STRING_KEYS.includes(key as (typeof STRING_KEYS)[number])) {
      if (typeof value !== "string") {
        warnings.push(`"${display}" must be a string — ignored`);
        return false;
      }
      (config as Record<string, unknown>)[key] = value;
    } else if (key === "debugSource") {
      // accepts true/false and 1/0 ("set to true or 1")
      if (value === true || value === 1) config.debugSource = true;
      else if (value === false || value === 0) config.debugSource = false;
      else {
        warnings.push(`"${display}" must be a boolean or 1/0 — ignored`);
        return false;
      }
    } else if (BOOLEAN_KEYS.includes(key as (typeof BOOLEAN_KEYS)[number])) {
      if (typeof value !== "boolean") {
        warnings.push(`"${display}" must be a boolean — ignored`);
        return false;
      }
      (config as Record<string, unknown>)[key] = value;
    } else if (key === "sections" || key === "codeLanguageExclude") {
      if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) {
        warnings.push(`"${display}" must be an array of strings — ignored`);
        return false;
      }
      (config as Record<string, unknown>)[key] = value;
    } else if (NUMBER_KEYS.includes(key as (typeof NUMBER_KEYS)[number])) {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        warnings.push(`"${display}" must be a number — ignored`);
        return false;
      }
      if (key === "codeLanguageConfidence" && (value < 0 || value > 1)) {
        warnings.push(`"${display}" must be between 0 and 1 — ignored`);
        return false;
      }
      (config as Record<string, unknown>)[key] = value;
    } else if (key in ENUMS) {
      if (typeof value !== "string" || !ENUMS[key].includes(value)) {
        warnings.push(`"${display}" must be one of ${ENUMS[key].join(" | ")} — ignored`);
        return false;
      }
      (config as Record<string, unknown>)[key] = value;
    } else {
      warnings.push(`unknown setting "${display}" — ignored`);
      return false;
    }
    return true;
  };

  const obj = parsed as Record<string, unknown>;
  for (const [key, value] of Object.entries(obj)) {
    const group = GROUPS[key];
    if (group) {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        warnings.push(`"${key}" must be an object (a settings group) — ignored`);
        continue;
      }
      for (const [fileKey, inner] of Object.entries(value as Record<string, unknown>)) {
        const entry = group.find((g) => g.fileKey === fileKey);
        if (!entry) {
          warnings.push(`unknown setting "${key}.${fileKey}" — ignored`);
          continue;
        }
        applyKey(entry.key, inner, `${key}.${fileKey}`);
      }
      continue;
    }
    // Legacy flat form; renamed keys point at their new grouped location.
    if (key in RENAMED_KEYS) {
      warnings.push(`"${key}" moved — use ${RENAMED_KEYS[key]}`);
    }
    applyKey(key, value, key);
  }
  return { config, warnings };
}
