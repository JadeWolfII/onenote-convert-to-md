// Local single-note conversion: converts one stored OneNote page HTML file
// (e.g. a `_source/<page>.html` dump written with --debug-source) to Markdown
// without any Graph API call — for fast iteration on the converter itself.
//
//   onenote-convert-to-md convert --source <file.html> [--out <file.md|dir>]
//
// Images and attachments keep their original src/href (Graph resource URLs
// cannot be downloaded without a token) and internal onenote: links stay
// as-is; the page title is the source file's base name.

import path from "node:path";
import { extractTags, htmlToMd } from "./html-to-md.ts";
import { detectCodeLanguages, tidyProseEntities } from "./code-lang.ts";
import { frontmatterBlock } from "./frontmatter.ts";

/**
 * Resolves the `convert` command's output file. Precedence:
 * 1. explicit `--out` — a `.md` path is the file, anything else a directory
 *    receiving `<base>.md`;
 * 2. `outToSourceParent` — the parent folder of the source file's folder
 *    (a `_source/<page>.html` lands next to `_source/`, where the note's
 *    .md belongs in a full export);
 * 3. `outDir` from the settings file;
 * 4. default — `<base>.md` next to the source file.
 */
export function resolveConvertOutFile(
  srcFile: string,
  outArg: string | undefined,
  outToSourceParent: boolean,
): string {
  const base = path.basename(srcFile, path.extname(srcFile));
  if (outArg) {
    return outArg.toLowerCase().endsWith(".md")
      ? outArg
      : path.join(outArg, `${base}.md`);
  }
  if (outToSourceParent) {
    return path.join(path.dirname(path.dirname(srcFile)), `${base}.md`);
  }
  return path.join(path.dirname(srcFile), `${base}.md`);
}

export interface LocalConvertOptions {
  /** Note title (usually the source file's base name). */
  title: string;
  /**
   * Emit a YAML frontmatter block (title + tags extracted from the HTML;
   * no created/modified dates are available locally) (default: true).
   */
  frontmatter?: boolean;
  /** How to render OneNote highlights: "mark" (default) | "color". */
  highlightStyle?: "mark" | "color";
  /**
   * Tag code blocks with the detected language: "thorough" (default) tags
   * renderer-identified code (marked monospace/`<pre>`) plus whole
   * plain-text segments | "marked" (fences only) | "aggressive"
   * (experimental, also plain paragraphs) | "off" — same semantics as in
   * the Graph export.
   */
  codeLanguageDetection?: "thorough" | "marked" | "aggressive" | "off";
  /** Minimum detection confidence (0–1) for a language tag. */
  codeLanguageConfidence?: number;
  /** Languages never tagged (default ["markdown"]). */
  codeLanguageExclude?: string[];
  /** Refine detected `sql` fences to sub-dialect tags (default: false). */
  sqlDialects?: boolean;
  log?: (message: string) => void;
}

/**
 * Converts one stored page HTML string to a full Markdown document. Mirrors
 * the per-page pipeline in export.ts (htmlToMd → code-language post-pass →
 * title → frontmatter), minus everything that needs Graph (resource
 * downloads, internal-link rewriting).
 */
export async function convertSourceHtml(
  html: string,
  opts: LocalConvertOptions,
): Promise<string> {
  const log = opts.log ?? (() => {});
  let body = htmlToMd(html, {
    // No resolvers: images/attachments keep original src/href, onenote:
    // links are left untouched.
    highlightStyle: opts.highlightStyle,
  }).trim();
  // Async post-pass: tag bare code fences with the detected language
  // (warn-once if the detection model cannot load).
  const codeScope = opts.codeLanguageDetection ?? "thorough";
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
  body = tidyProseEntities(body);
  // Title: prepend the note name as H1 unless the body already starts with one.
  if (!body.startsWith("# ")) {
    body = `# ${opts.title}` + (body ? `\n\n${body}` : "");
  }
  if (opts.frontmatter ?? true) {
    const fm = frontmatterBlock({ id: "", title: opts.title }, extractTags(html));
    return `${fm}\n\n${body}`;
  }
  return body;
}
