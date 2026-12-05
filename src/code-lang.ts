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
// Default threshold is therefore 0.2; use ≥ 0.5 when scope is "all".

export type CodeLanguageScope = "blocks" | "all" | "off";

export interface CodeLangOptions {
  /**
   * Where to look for code: "blocks" (default) tags only the fenced blocks
   * the renderer produced from OneNote-marked code (monospace blocks,
   * `<pre>`) or from whole-div pasted snippets — plain paragraphs are left
   * alone (in OneNote HTML every line is its own paragraph, so
   * paragraph-level heuristics misfire); "all" (experimental) additionally
   * tests every plain paragraph (guarded only by the size gate + confidence —
   * higher false-positive risk); "off" disables detection.
   */
  scope?: CodeLanguageScope;
  /**
   * Minimum model confidence (0–1) for the top candidate to be tagged.
   * Default 0.2 (see module header for calibration); ≥ 0.5 recommended when
   * scope is "all".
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

/** Maps a model language ID to a Markdown fence tag. */
export function fenceTag(languageId: string): string {
  const id = languageId.toLowerCase();
  return LANG_TAGS[id] ?? id.replace(/[^a-z0-9+#-]/g, "");
}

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
  return text.replace(/&nbsp;/g, " ").replace(/\\([\\`*_[\]])/g, "$1");
}

/** True for blocks made only of image/link embeds (e.g. pasted screenshots) — never code. */
function isImageLinkOnly(text: string): boolean {
  const lines = text.split("\n").filter((l) => l.trim() !== "");
  // link targets may contain one level of nested parens (Graph resource URLs
  // have users('…') in them)
  const target = String.raw`\((?:[^()]|\([^()]*\))*\)`;
  const line = new RegExp(String.raw`^\s*(?:!\[[^\]]*\]${target}|\[[^\]]*\]${target})\s*$`);
  return lines.length > 0 && lines.every((l) => line.test(l));
}

interface Segment {
  kind: "text" | "fence";
  lines: string[];
  /** fence only: opening fence line (e.g. "```"), info string, raw content lines */
  fenceChar?: string;
  fenceLen?: number;
  info?: string;
  content?: string[];
}

/**
 * True when a text chunk between two fences is only separators/blank lines/
 * comment-only lines (e.g. the `---` block separators OneNote positioned
 * blocks produce) — such a gap means "same pasted snippet", not two snippets.
 */
function isSeparatorOnly(text: string): boolean {
  return text
    .split("\n")
    .every((l) => !l.trim() || /^\s*(?:-{3,}|--|\/\/|#|;|\/\*|\*|\*\/)\s*$/.test(l));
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

/**
 * Tags code blocks in a rendered Markdown document with their language.
 * Scope "blocks" (default): fenced blocks without a language tag and
 * indented code runs. Scope "all": additionally plain paragraphs that pass
 * the code-ish pre-filter. Scope "off": returns the input unchanged.
 */
export async function detectCodeLanguages(
  md: string,
  opts: CodeLangOptions = {},
): Promise<string> {
  const scope = opts.scope ?? "blocks";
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
  // Merge adjacent untagged fences whose gap is only separators/comments:
  // OneNote delivers one pasted snippet as several positioned blocks →
  // several fences separated by `---` — the user pasted one block of code.
  const segs = segment(md);
  const merged: Segment[] = [];
  for (const s of segs) {
    const prev = merged[merged.length - 1];
    const prevPrev = merged[merged.length - 2];
    const untaggedFence = (x: Segment | undefined): x is Segment =>
      x?.kind === "fence" && !(x.info ?? "");
    if (untaggedFence(s) && untaggedFence(prev)) {
      // adjacent fences (blank-only gap was dropped at segmentation)
      prev.content = [...(prev.content ?? []), "", ...(s.content ?? [])];
      continue;
    }
    if (
      untaggedFence(s) &&
      prev?.kind === "text" && isSeparatorOnly(prev.lines.join("\n")) &&
      untaggedFence(prevPrev)
    ) {
      // fences separated by a `---`/comment-only text segment
      merged.pop(); // drop the separator text
      prevPrev.content = [...(prevPrev.content ?? []), "", ...(s.content ?? [])];
      continue;
    }
    merged.push(s);
  }
  for (const seg of merged) {
    if (seg.kind === "fence") {
      const info = seg.info ?? "";
      if (info) {
        parts.push([seg.fenceChar!.repeat(seg.fenceLen!) + info, ...(seg.content ?? []), seg.fenceChar!.repeat(seg.fenceLen!)].join("\n"));
        continue;
      }
      const content = (seg.content ?? []).join("\n");
      const tag = await detectOne(model, content, confidence, exclude, sqlDialects);
      const fence = seg.fenceChar!.repeat(seg.fenceLen!);
      parts.push([fence + (tag ?? ""), ...(seg.content ?? []), fence].join("\n"));
      continue;
    }
    // plain-text segment: split into blocks on blank lines
    const blocks = seg.lines.join("\n").split(/\n{2,}/);
    const rendered: string[] = [];
    if (scope === "all") {
      // Scope "all" (experimental): test every plain paragraph individually,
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
            block.split("\n").map((l) => l.replace(/^(?: {4}|\t)/, "")).join("\n"),
          );
          const tag = await detectOne(model, content, confidence, exclude, sqlDialects);
          rendered.push(tag ? ["```" + tag, content, "```"].join("\n") : block);
          continue;
        }
        if (isImageLinkOnly(block)) {
          rendered.push(block); // image/link-only block — never code
          continue;
        }
        const content = rawCodeFromMd(block);
        const tag = await detectOne(model, content, confidence, exclude, sqlDialects);
        rendered.push(tag ? ["```" + tag, content, "```"].join("\n") : block);
      }
      const joinedAll = rendered.join("\n\n");
      if (joinedAll) parts.push(joinedAll);
      continue;
    }
    // Scope "blocks": plain text passes through unchanged. Only fences the
    // renderer produced from OneNote-marked code (monospace blocks, <pre>)
    // or whole-div code pastes are tagged (above). Paragraph-level detection
    // is not applicable: in OneNote HTML every line is its own <p>, so
    // per-paragraph heuristics misfire (tables, URLs, stray lines). Scope
    // "all" (experimental) is the mode that tests plain paragraphs.
    parts.push(seg.lines.join("\n"));
  }
  return parts.join("\n\n");
}
