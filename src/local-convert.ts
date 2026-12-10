// Local single-note conversion: converts one stored OneNote page HTML file
// (e.g. a `_source/<page>.html` dump written with --debug-source) to Markdown.
//
//   onenote-convert-to-md convert --source <file.html> [--out <file.md|dir>]
//
// Internal onenote: links stay as-is and the page title is the source file's
// base name. Images/attachments with an http(s) src/href are downloaded into
// `_images/` / `_attachments/` next to the output .md and the links are
// rewritten (pass a fetchResource; Graph resource URLs need an authenticated
// one, plain internet URLs are fetched directly); non-http references and
// failed downloads keep their original src/href.

import path from "node:path";
import { extractTags, htmlToMd } from "./html-to-md.ts";
import { detectCodeLanguages, tidyProseEntities } from "./code-lang.ts";
import { frontmatterBlock } from "./frontmatter.ts";
import { sanitizeFilename } from "./sanitize.ts";
import {
  downloadPageResources,
  freshResourceDirState,
  type ConflictPolicy,
  type ResourceFetcher,
} from "./resources.ts";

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
   * Tag code blocks with the detected language: "marked" (default, fences
   * only — renderer-identified marked monospace/`<pre>`) | "thorough" (also
   * whole plain-text segments) | "aggressive" (experimental, also plain
   * paragraphs) | "off" — same semantics as in the Graph export.
   */
  codeLanguageDetection?: "thorough" | "marked" | "aggressive" | "off";
  /** Minimum detection confidence (0–1) for a language tag. */
  codeLanguageConfidence?: number;
  /** Languages never tagged (default ["markdown"]). */
  codeLanguageExclude?: string[];
  /** Refine detected `sql` fences to sub-dialect tags (default: false). */
  sqlDialects?: boolean;
  /**
   * Download img/attachment resources with an http(s) src/href into
   * `<pageDir>/_images` / `_attachments` and rewrite the links to the local
   * files (default: true when both fetchResource and pageDir are given;
   * disable with false to keep the original src/href). Non-http references
   * (onenote: links, relative paths) and failed downloads are kept as-is.
   */
  downloadResources?: boolean;
  /** Directory of the output .md file — `_images`/`_attachments` go next to it. */
  pageDir?: string;
  /** Base name for `<page>_<n>.<ext>` image files (default: sanitized title). */
  pageBase?: string;
  /**
   * Downloads one resource URL → bytes + content type. Graph resource URLs
   * need an authenticated fetcher (a Graph client); plain internet URLs can
   * be fetched directly. Only http(s) URLs reach this.
   */
  fetchResource?: ResourceFetcher;
  /** Policy for existing _images/_attachments files (default: "skip"). */
  onConflict?: ConflictPolicy;
  log?: (message: string) => void;
}

/**
 * Converts one stored page HTML string to a full Markdown document. Mirrors
 * the per-page pipeline in export.ts (resource downloads → htmlToMd →
 * code-language post-pass → title → frontmatter). Internal-link rewriting
 * needs the export's page map and stays Graph-only; resource downloads work
 * here whenever a fetchResource + pageDir are supplied.
 */
export async function convertSourceHtml(
  html: string,
  opts: LocalConvertOptions,
): Promise<string> {
  const log = opts.log ?? (() => {});
  // Download resources first, so the converter can rewrite them to local
  // paths. Without fetchResource/pageDir (or with downloadResources: false)
  // images/attachments keep their original src/href, onenote: links stay.
  let imageResolver: ((src: string, alt: string) => string | null) | undefined;
  let attachmentResolver: ((href: string, text: string) => string | null) | undefined;
  let resourceUrlResolver: ((url: string) => string | null) | undefined;
  if ((opts.downloadResources ?? true) && opts.fetchResource && opts.pageDir) {
    const downloaded = await downloadPageResources(html, {
      pageDir: opts.pageDir,
      pageBase: opts.pageBase ?? sanitizeFilename(opts.title),
      fetchResource: opts.fetchResource,
      onConflict: opts.onConflict ?? "skip",
      log,
      state: freshResourceDirState(),
      webAttachments: true,
    });
    imageResolver = (src, alt) => {
      const local = downloaded.imagePaths.get(src);
      return local ? `![${alt}](${local})` : null;
    };
    attachmentResolver = (href) => downloaded.attachmentPaths.get(href) ?? null;
    resourceUrlResolver = (url) =>
      downloaded.imagePaths.get(url) ?? downloaded.attachmentPaths.get(url) ?? null;
  }
  let body = htmlToMd(html, {
    imageResolver,
    attachmentResolver,
    resourceUrlResolver,
    highlightStyle: opts.highlightStyle,
  }).trim();
  // Async post-pass: tag bare code fences with the detected language
  // (warn-once if the detection model cannot load).
  const codeScope = opts.codeLanguageDetection ?? "marked";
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
