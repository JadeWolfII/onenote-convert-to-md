// Code-block language detection.
//
// Tags bare Markdown fences with the programming language (``` → ```sql)
// using @vscode/vscode-languagedetection — the model VS Code itself uses
// (guesslang's TensorFlow model, bundled inside the package; the package is
// the project's first runtime dependency and has no transitive deps).
//
// This module is the async post-pass: htmlToMd() stays synchronous and emits
// bare fences for <pre> / all-monospace blocks; detectCodeLanguages() then
// tags them per page in export.ts.
//
// Confidence calibration (measured on @vscode/vscode-languagedetection
// 1.0.23): the model spreads probability over 54 classes, so real code's
// top-1 is typically 0.25–0.96 (C# 0.96, bash 0.67, html 0.79, java 0.33,
// python 0.28, sql 0.27, json 0.26) while English prose stays ≤ ~0.05.
// Default threshold is therefore 0.2; use ≥ 0.5 when scope is "aggressive".

/** User-facing detection scopes (see CodeLangOptions.scope). */
export const CODE_LANGUAGE_SCOPES = ["thorough", "marked", "aggressive", "off"] as const;

export type CodeLanguageScope = (typeof CODE_LANGUAGE_SCOPES)[number];

export interface CodeLangOptions {
  /**
   * Where to look for code: "marked" (default) tags only the fenced blocks
   * the renderer produced from OneNote-marked code (monospace blocks,
   * `<pre>`); "thorough" additionally tests each plain-text segment (one
   * positioned div in the source HTML) as a single snippet — plain-font
   * pasted code stays unmarked in OneNote, so the model is the only
   * reliable signal; text segments directly adjacent to a fence are
   * skipped (the user already marked code there — the rest of that div is
   * prose); "aggressive" (experimental) additionally tests every plain
   * paragraph split on blank lines (guarded only by the size gate +
   * confidence — higher false-positive risk); "off" disables detection.
   */
  scope?: CodeLanguageScope;
  /**
   * Minimum model confidence (0–1) for the top candidate to be tagged.
   * Default 0.2 (see module header for calibration); ≥ 0.5 recommended when
   * scope is "aggressive".
   */
  confidence?: number;
  /**
   * Called when the detection model cannot be loaded (e.g. the package is
   * not installed, or its model files are missing in a bundled context like
   * the VS Code extension .vsix). Detection is best-effort: on failure the
   * Markdown is returned unchanged.
   */
  onWarning?: (message: string) => void;
  /**
   * Languages never tagged — matched against both the model's language id
   * and the final fence tag, case-insensitive. Default `["markdown"]`: the
   * model confuses image/link-only blocks (`![...](...)` lines) with
   * Markdown, and pasted Markdown source is rare in notes. Set `[]` to
   * re-enable.
   */
  exclude?: string[];
  /**
   * Refine a detected `sql` fence to a sub-dialect tag (`plsql`, `tsql`, …)
   * via keyword scoring. Default **false** — plain `sql` is emitted, which
   * every Markdown renderer highlights (Obsidian does not know the
   * sub-dialects).
   */
  sqlDialects?: boolean;
}

/**
 * Tags code blocks in a rendered Markdown document with their language.
 * Scope "marked" (default): fenced blocks without a language tag.
 * Scope "thorough": additionally each plain-text segment (one positioned
 * div) tested as a whole — segments adjacent to a fence are left alone.
 * Scope "aggressive" (experimental): additionally every plain paragraph
 * split on blank lines. Scope "off": returns the input unchanged.
 */
export async function detectCodeLanguages(
  md: string,
  opts: CodeLangOptions = {},
): Promise<string> {
  const scope = opts.scope ?? "marked";
  if (scope === "off" || !md) return md;
  const confidence = opts.confidence ?? 0.2;
  // this is a converter TO Markdown — tagging a block "markdown" is never
  // useful (and the model confuses image/link-only blocks with Markdown),
  // so "markdown" is excluded by default; override via opts.exclude
  const exclude = new Set((opts.exclude ?? ["markdown"]).map((s) => s.toLowerCase()));
  const sqlDialects = opts.sqlDialects ?? false;
  const model = await getModel(opts.onWarning);
  if (!model) return md;

  const parts: string[] = [];
  // Strict per-element processing: each fence and each text segment is
  // handled on its own — no merging of adjacent fences (OneNote may deliver
  // one paste as several positioned blocks; each becomes its own fence).
  const merged = segment(md);
  for (let idx = 0; idx < merged.length; idx++) {
    const seg = merged[idx];
    if (seg.kind === "fence") {
      const info = seg.info ?? "";
      if (info) {
        parts.push(fencedBlock(seg.fenceChar!.repeat(seg.fenceLen!) + info, seg.content ?? [], seg.fenceChar!.repeat(seg.fenceLen!)));
        continue;
      }
      const content = (seg.content ?? []).join("\n");
      const tag = await detectOne(model, content, confidence, exclude, sqlDialects);
      const fence = seg.fenceChar!.repeat(seg.fenceLen!);
      parts.push(fencedBlock(fence + (tag ?? ""), seg.content ?? [], fence));
      continue;
    }
    if (scope === "thorough") {
      // One positioned div arrives as one chunk between `---` separators
      // (the page title heading may sit at the start of the first chunk).
      // Each chunk is tested as a single snippet — blank lines inside a
      // paste are part of the code. Segments adjacent to a fence are
      // skipped: the user already marked code inside that div, the rest
      // is prose. Raw web-paste HTML regions (marker comments) pass through
      // untouched — they are rendered as HTML by the viewer, never code here.
      const adjacentFence = merged[idx - 1]?.kind === "fence" || merged[idx + 1]?.kind === "fence";
      const original = seg.lines.join("\n");
      const renderedRegions = await Promise.all(
        splitRawPaste(original).map(async (region) => {
          if (region.raw) return region.text;
          const chunks = region.text.split(/^---[ \t]*$/m);
          let changed = false;
          const renderedChunks = await Promise.all(
            chunks.map(async (chunk) => {
              if (adjacentFence) return chunk;
              const lines = chunk.split("\n");
            let h = 0;
            while (h < lines.length && /^#{1,6}\s/.test(lines[h])) h++;
            const head = lines.slice(0, h);
            // Peel off image embeds (a multi-line ![…](…) is consumed whole)
            // and link/URL lines — links and images are never code and stay
            // outside the fence. The REST of the div is tested as ONE snippet
            // (a single model call over the whole remaining text, not line by
            // line). A chunk of only links/images is not code (URL lists score
            // as "ini" with the model).
            const textLines: string[] = [];
            const leadLinks: string[] = [];
            const trailLinks: string[] = [];
            let inEmbed = false;
            let seenText = false;
            for (let i = h; i < lines.length; i++) {
              const line = lines[i];
              if (ATTACHMENTS_HEADING.test(line)) {
                // A trailing "## Attachments" section (hoisted by the renderer)
                // and everything after it is never code — stays outside the fence.
                trailLinks.push(...lines.slice(i));
                break;
              }
              let link = inEmbed || isNonCodeLine(line);
              if (!link && /^\s*!\[/.test(line)) {
                inEmbed = true; // image embed whose alt text spans lines
                link = true;
              }
              if (inEmbed && /\]\([^)]*\)\s*$/.test(line)) inEmbed = false;
              if (link) (seenText ? trailLinks : leadLinks).push(line);
              else {
                seenText = true;
                textLines.push(line);
              }
            }
            if (!textLines.some((l) => l.trim() !== "")) return chunk;
            const content = rawCodeFromMd(stripHtmlComments(textLines.join("\n"))).replace(/^\n+/, "").replace(/\n+$/, "");
            const tag = await detectOne(model, content, confidence, exclude, sqlDialects);
            if (!tag) return chunk;
            changed = true;
            const fence = fencedBlock("```" + tag, content, "```");
            const pieces = [
              head.join("\n"),
              ...(leadLinks.length ? [leadLinks.join("\n")] : []),
              fence,
              ...(trailLinks.length ? [trailLinks.join("\n")] : []),
            ].filter((s) => s !== "");
            return pieces.join("\n\n");
              }),
            );
          return changed ? renderedChunks.join("\n\n---\n\n") : region.text;
        }),
      );
      parts.push(renderedRegions.join(""));
      continue;
    }
    // plain-text segment: split into blocks on blank lines
    const blocks = seg.lines.join("\n").split(/\n{2,}/);
    const rendered: string[] = [];
    if (scope === "aggressive") {
      // Scope "aggressive" (experimental): test every plain paragraph individually,
      // no pre-filter (guarded only by the size gate + confidence — higher
      // false-positive risk).
      for (const block of blocks) {
        const nonEmpty = block.split("\n").filter((l) => l.trim() !== "");
        if (nonEmpty.length === 0) {
          rendered.push(block);
          continue;
        }
        const indented = nonEmpty.every((l) => /^(?: {4,}|\t)/.test(l));
        if (indented && nonEmpty.length >= 2) {
          const content = rawCodeFromMd(
            stripHtmlComments(block).split("\n").map((l) => l.replace(/^(?: {4}|\t)/, "")).join("\n"),
          );
          const tag = await detectOne(model, content, confidence, exclude, sqlDialects);
          rendered.push(tag ? fencedBlock("```" + tag, content, "```") : block);
          continue;
        }
        if (isImageLinkOnly(block)) {
          rendered.push(block); // image/link-only block — never code
          continue;
        }
        const content = rawCodeFromMd(stripHtmlComments(block));
        const tag = await detectOne(model, content, confidence, exclude, sqlDialects);
        rendered.push(tag ? fencedBlock("```" + tag, content, "```") : block);
      }
      const joinedAll = rendered.join("\n\n");
      if (joinedAll) parts.push(joinedAll);
      continue;
    }
    // Scope "marked": plain text passes through unchanged. Only fences the
    // renderer produced from OneNote-marked code (monospace blocks, <pre>)
    // are tagged (above). Scope "thorough" tests whole text segments (above);
    // scope "aggressive" (experimental) tests plain paragraphs per blank-line block.
    parts.push(seg.lines.join("\n"));
  }
  return parts.join("\n\n");
}

/**
 * Warm the detection model (the one-time lazy load in getModel) — call at
 * export start so the first page doesn't pay the load cost. No-op afterwards.
 */
export async function preloadCodeLanguageModel(): Promise<void> {
  await getModel();
}

/** Maps a model language ID to a Markdown fence tag. */
export function fenceTag(languageId: string): string {
  const id = languageId.toLowerCase();
  return LANG_TAGS[id] ?? id.replace(/[^a-z0-9+#-]/g, "");
}

/** Picks a SQL dialect for a snippet the model called "sql", or null for plain SQL. */
export function sqlDialect(code: string): string | null {
  const scores = new Map<string, number>();
  let signals = 0;
  for (const [dialect, re, weight] of SQL_DIALECT_RULES) {
    if (re.test(code)) {
      scores.set(dialect, (scores.get(dialect) ?? 0) + weight);
      signals++;
    }
  }
  let best: string | null = null;
  let bestScore = 0;
  for (const [d, s] of scores) {
    if (s > bestScore) {
      best = d;
      bestScore = s;
    }
  }
  // need at least 2 distinct rules to fire and a clear winner
  if (best && signals >= 2 && bestScore >= 3) return best;
  return null;
}

/**
 * Tidies renderer whitespace entities in prose: a single `&nbsp;` becomes a
 * plain space, but runs of `&nbsp;` stay — they are alignment padding or
 * list-indent markers, and plain spaces there would collapse or turn the line
 * into an indented code block. Fenced code is left alone (rawCodeFromMd already
 * turns its `&nbsp;` into plain spaces when the fence was created).
 */
export function tidyProseEntities(md: string): string {
  if (!md.includes("&nbsp;")) return md;
  let inFence = false;
  let inPaste = false; // raw web-paste HTML region — keep its &nbsp; for faithful rendering
  return md
    .split("\n")
    .map((l) => {
      if (/^(`{3,}|~{3,})/.test(l)) inFence = !inFence;
      if (l.includes("<!-- onenote-web-paste:")) inPaste = true;
      if (l.includes("<!-- /onenote-web-paste -->")) inPaste = false;
      return inFence || inPaste ? l : l.replace(/(&nbsp;)+/g, (m) => (m.length === 6 ? " " : m));
    })
    .join("\n");
}

async function getModel(onWarning?: (m: string) => void): Promise<ModelOperationsLike | null> {
  if (modelState.failed) return null;
  modelState.loading ??= (async () => {
    try {
      // CJS package: named export may live on .default depending on the loader
      const mod = (await import("@vscode/vscode-languagedetection")) as Record<string, unknown> & {
        default?: Record<string, unknown>;
      };
      const ctor = (mod.ModelOperations ?? mod.default?.ModelOperations) as
        | (new () => ModelOperationsLike)
        | undefined;
      if (!ctor) throw new Error("ModelOperations export not found");
      modelState.ops = new ctor();
      return modelState.ops;
    } catch (err) {
      modelState.failed = true;
      onWarning?.(`code-language detection unavailable (${(err as Error).message}); code fences stay untagged`);
      return null;
    }
  })();
  return modelState.loading;
}

/** Top-1 language tag for a code snippet, or null when below the threshold / too small / excluded / model error. */
async function detectOne(
  model: ModelOperationsLike,
  content: string,
  confidence: number,
  exclude: Set<string>,
  sqlDialects: boolean,
): Promise<string | null> {
  if (!bigEnough(content)) return null;
  let results: ModelResult[];
  try {
    results = await model.runModel(content);
  } catch {
    return null; // a single bad candidate must not fail the export
  }
  if (!results || results.length === 0) return null;
  const top = [...results].sort((a, b) => b.confidence - a.confidence)[0];
  if (top.confidence < confidence) return null;
  if (exclude.has(top.languageId.toLowerCase())) return null;
  if (top.languageId.toLowerCase() === "sql") {
    if (!sqlDialects) return exclude.has("sql") ? null : "sql";
    const dialect = sqlDialect(content) ?? "sql";
    return exclude.has(dialect) ? null : dialect;
  }
  const tag = fenceTag(top.languageId);
  return exclude.has(tag) ? null : tag;
}

/** Splits Markdown into fence segments and plain-text segments. */
function segment(md: string): Segment[] {
  const lines = md.split("\n");
  const out: Segment[] = [];
  let text: string[] = [];
  const flushText = () => {
    // blank lines around a fence belong to the separator, not the text
    while (text.length > 0 && !text[0].trim()) text.shift();
    while (text.length > 0 && !text[text.length - 1].trim()) text.pop();
    if (text.length > 0) {
      out.push({ kind: "text", lines: text });
      text = [];
    }
  };
  let i = 0;
  while (i < lines.length) {
    const open = /^(`{3,}|~{3,})(.*)$/.exec(lines[i]);
    if (open) {
      const char = open[1][0];
      const len = open[1].length;
      const info = open[2].trim();
      // for backtick fences the info string cannot contain a backtick
      if (char === "`" && info.includes("`")) {
        text.push(lines[i]);
        i++;
        continue;
      }
      flushText();
      const content: string[] = [];
      i++;
      const closeRe = new RegExp(`^${char === "`" ? "`" : "~"}{${len},}\\s*$`);
      while (i < lines.length && !closeRe.test(lines[i])) {
        content.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // consume the closing fence
      out.push({ kind: "fence", lines: [], fenceChar: char, fenceLen: len, info, content });
      continue;
    }
    text.push(lines[i]);
    i++;
  }
  flushText();
  return out;
}

/** Snippets below this size are not worth guessing on — left untagged. */
function bigEnough(content: string): boolean {
  const lines = content.split("\n").filter((l) => l.trim() !== "").length;
  return lines >= 3 || content.length >= 40;
}

/**
 * Un-escapes renderer Markdown artifacts inside a snippet that is about to
 * become a fenced code block: `&nbsp;` alignment markers → plain spaces and
 * `\_`-style backslash escapes → literal characters (code spans/fences want
 * raw text).
 */
function rawCodeFromMd(text: string): string {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/\uFFFC/g, " ") // inline-object placeholder glyph → plain space in code
    .replace(/\\([\\`*_[\]])/g, "$1");
}

/** Joins an opening fence line, content and closing fence into one block. */
function fencedBlock(open: string, body: string | string[], close: string): string {
  return [open, ...(Array.isArray(body) ? body : [body]), close].join("\n");
}

/**
 * Splits text into raw-paste regions (`raw: true` — passed through untouched)
 * and plain text. Concatenating all parts reproduces the input exactly.
 */
function splitRawPaste(text: string): { raw: boolean; text: string }[] {
  const out: { raw: boolean; text: string }[] = [];
  let last = 0;
  for (const m of text.matchAll(RAW_PASTE_RE)) {
    if (m.index > last) out.push({ raw: false, text: text.slice(last, m.index) });
    out.push({ raw: true, text: m[0] });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ raw: false, text: text.slice(last) });
  return out;
}

/**
 * True for a non-blank line that carries no testable text — an image embed,
 * link, bare URL or HTML comment, possibly combined (e.g. `![](…) <!-- … -->`).
 */
function isNonCodeLine(line: string): boolean {
  if (!line.trim()) return false; // blank lines stay neutral separators
  const rest = stripHtmlComments(line).trim();
  return rest === "" || isImageLinkLine(rest);
}

/** True for blocks made only of image/link embeds or comments (e.g. pasted screenshots) — never code. */
function isImageLinkOnly(text: string): boolean {
  const lines = text.split("\n").filter((l) => l.trim() !== "");
  return lines.length > 0 && lines.every(isNonCodeLine);
}

/** True for a single line that is only an image embed, link or bare URL — never code by itself. */
function isImageLinkLine(line: string): boolean {
  return IMAGE_EMBED_LINE.test(line) || LINK_LINE.test(line);
}

/** Removes inline HTML comments (e.g. `<!-- onenote-image-alt: … -->`). */
function stripHtmlComments(s: string): string {
  return s.replace(/<!--[\s\S]*?-->/g, "");
}

interface ModelResult {
  languageId: string;
  confidence: number;
}

interface ModelOperationsLike {
  runModel(content: string): Promise<ModelResult[]>;
  dispose(): void;
}

// The model is loaded lazily (dynamic import) and created once per process,
// shared across pages/notebooks. A load failure is cached: detection then
// becomes a no-op for the rest of the process.
let modelState: { ops?: ModelOperationsLike; failed?: boolean; loading?: Promise<ModelOperationsLike | null> } = {};

interface Segment {
  kind: "text" | "fence";
  lines: string[];
  /** fence only: opening fence line (e.g. "```"), info string, raw content lines */
  fenceChar?: string;
  fenceLen?: number;
  info?: string;
  content?: string[];
}

/** guesslang language IDs → Markdown fence tags. Unknown IDs pass through lowercased. */
const LANG_TAGS: Record<string, string> = {
  py: "python",
  cs: "csharp",
  ts: "typescript",
  js: "javascript",
  tsx: "tsx",
  jsx: "jsx",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  fish: "fish",
  ps1: "powershell",
  bat: "batch",
  cmd: "batch",
  cpp: "cpp",
  cxx: "cpp",
  "c++": "cpp",
  h: "c",
  hpp: "cpp",
  fs: "fsharp",
  hs: "haskell",
  ml: "ocaml",
  clj: "clojure",
  elisp: "elisp",
  lisp: "lisp",
  scheme: "scheme",
  ex: "elixir",
  erl: "erlang",
  kt: "kotlin",
  md: "markdown",
  yml: "yaml",
  pas: "pascal",
  pm: "perl",
  scss: "scss",
  less: "less",
  makefile: "makefile",
  dockerfile: "dockerfile",
  ipynb: "json",
  "objective-c": "objc",
  mm: "objcpp",
};

/**
 * SQL sub-dialect refinement. The model has a single "sql" class, but
 * OneNote notes are usually Oracle PL/SQL or T-SQL — keyword scoring picks
 * the dialect when the model says "sql". Requires ≥ 2 distinct signals so a
 * single stray keyword cannot flip the tag; otherwise plain "sql".
 */
const SQL_DIALECT_RULES: [dialect: string, re: RegExp, weight: number][] = [
  // T-SQL (SQL Server)
  ["tsql", /\bEXEC\s+sp_\w+/i, 2],
  ["tsql", /\bsp_OA\w+/i, 2],
  ["tsql", /\bDECLARE\s+@\w+/i, 2],
  ["tsql", /\bSET\s+@\w+\s*=/i, 1],
  ["tsql", /@\w+\s+OUT\b/i, 1],
  ["tsql", /\bOPENJSON\s*\(/i, 2],
  ["tsql", /\bNVARCHAR\s*\(/i, 1],
  ["tsql", /^\s*GO\s*$/im, 1],
  ["tsql", /\bIDENTITY\s*\(/i, 1],
  // PL/SQL (Oracle)
  ["plsql", /\bvarchar2\s*\(/i, 2],
  ["plsql", /\b(?:FUNCTION|PROCEDURE)\b[\s\S]{0,200}?\bRETURN\b/i, 2],
  ["plsql", /:=/, 1],
  ["plsql", /\bDBMS_\w+/i, 2],
  ["plsql", /\bEXCEPTION\b/i, 1],
  ["plsql", /\bCURSOR\s+\w+\s+IS\b/i, 2],
  ["plsql", /\bSYS_REFCURSOR\b/i, 2],
  ["plsql", /\bNUMBER\s*\(/i, 1],
  // PostgreSQL
  ["psql", /::/, 1],
  ["psql", /\bRETURNING\b/i, 2],
  ["psql", /\bSERIAL\b/i, 1],
  ["psql", /\bILIKE\b/i, 2],
  // MySQL
  ["mysql", /`[^`\n]+`/, 1],
  ["mysql", /\bAUTO_INCREMENT\b/i, 2],
  ["mysql", /\bENGINE\s*=/i, 1],
  // SQLite
  ["sqlite", /\bAUTOINCREMENT\b/i, 2],
  ["sqlite", /\bPRAGMA\s+\w+/i, 2],
  ["sqlite", /\bATTACH\s+DATABASE\b/i, 2],
];





// link targets may contain one level of nested parens (Graph resource URLs
// have users('…') in them)
const LINK_TARGET = String.raw`\((?:[^()]|\([^()]*\))*\)`;
const IMAGE_EMBED_LINE = new RegExp(String.raw`^\s*!\[[^\]]*\]${LINK_TARGET}\s*$`);
/** A text link `[…](…)` or a bare URL on its own line (some <a href> render as plain text); several links on one line count too. */
const LINK_LINE = new RegExp(
  String.raw`^\s*(?:(?:\[[^\]]*\]${LINK_TARGET}|(?:https?:\/\/|www\.)\S*)\s*)+$`,
  "i",
);

/** The renderer's hoisted attachments section heading (emitted by html-to-md.ts) — never code. */
const ATTACHMENTS_HEADING = /^#{1,6}\s+Attachments\s*$/;

/** A raw web-paste HTML region emitted by html-to-md (marker comments included). */
const RAW_PASTE_RE = /<!-- onenote-web-paste:[^\n]*-->[\s\S]*?<!-- \/onenote-web-paste -->/g;
