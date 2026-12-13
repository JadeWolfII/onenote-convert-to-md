export function cleanup(md: string): string {
  // Stash raw web-paste HTML regions: the tab-indented-line rule below would
  // otherwise rewrite their &nbsp; entities to plain spaces (paste lines are
  // tab-indented between tags), and the raw HTML must survive verbatim.
  const stash: string[] = [];
  md = md.replace(
    /<!-- onenote-web-paste:[^\n]*-->[\s\S]*?<!-- \/onenote-web-paste -->/g,
    (m) => `\u0000PASTE${stash.push(m) - 1}\u0000`,
  );
  md = md
    .replace(/[ \t]+\n/g, "\n")
    // An explicit <br/> between two blocks adds one extra newline on top of
    // the paragraph break (5+ total) — keep it as a blank-line marker so the
    // tight-run merger below does not absorb the intentional empty line.
    .replace(/\n{5,}/g, "\n\n\n")
    .replace(/\n{4,}/g, "\n\n")
    // Indented code-block lines (4+ leading spaces, not a list item) are not
    // entity-decoded by renderers — plain spaces are preserved inside code
    // blocks, so the &nbsp; alignment markers would show literally there.
    .replace(/^(?: {4,}|\t+)(?![-*+] |\d+[.)] )[^\n]*$/gm, (l) => l.replace(/&nbsp;/g, " "))
    // (paragraph-start indentation is preserved on purpose — blockInner
    // keeps the leading spaces of a block's first content line)
    // OneNote may split a list into several blocks — keep items tight:
    // no blank line or --- separator between consecutive list items
    // (a nested item may be indented).
    .replace(/^((?:[-*+]|\d+[.)]) [^\n]*)\n{2,}(?=^[ \t]*(?:[-*+]|\d+[.)]) )/gm, "$1\n")
    .replace(/^((?:[-*+]|\d+[.)]) [^\n]*)\n\n---\n\n(?=^[ \t]*(?:[-*+]|\d+[.)]) )/gm, "$1\n")
    .replace(/(?:---\n\n){2,}/g, "---\n\n")
    .trim()
    .replace(/^---\n\n/, ""); // no separator before the first block
  // Tighten runs of single-line plain paragraphs (unmarked lists, e.g. a
  // column of movie titles, or two Enter-adjacent lines) and
  // runs of indented lines (code blocks, e.g. SQL pasted into OneNote): join
  // them with single newlines so they form one block instead of separate
  // paragraphs with blank lines between. In OneNote, consecutive paragraphs
  // without an empty paragraph between them are adjacent lines, so plain
  // runs of 2+ tighten; code runs still need 3+ to count as one block.
  // Plain/code runs never merge into each other. Headings, list items,
  // separators, images and link-bearing lines are excluded. A block carrying
  // a leading-\n blank-line marker (explicit <br/> or &#160;-only paragraph
  // in OneNote) keeps its extra newline through the join, so intentional
  // blank lines survive tightening.
  const kindOf = (b: string): "plain" | "code" | null => {
    const core = b.replace(/^\n+/, ""); // leading \n = explicit <br/> blank-line marker
    if (core.includes("\u0000PASTE")) return null; // stashed raw web-paste region
    if (core.includes("\n")) return null;
    if (/^[ \t]+/.test(core)) {
      // indented code line (but not a nested list item)
      return /^(?:[-*+] |\d+[.)] )/.test(core.replace(/^[ \t]+/, "")) ? null : "code";
    }
    if (/^(?:#|[-*+] |\d+[.)] |---|!\[)/.test(core) || core.includes("](#")) return null;
    return "plain";
  };
  const out: string[] = [];
  let run: string[] = [];
  let runKind: "plain" | "code" | null = null;
  const flush = () => {
    const minRun = runKind === "code" ? 3 : 2;
    if (runKind && run.length >= minRun) out.push(run.join("\n"));
    else out.push(...run);
    run = [];
    runKind = null;
  };
  for (const block of md.split("\n\n")) {
    const k = kindOf(block);
    if (k !== null && k === runKind) run.push(block);
    else {
      flush();
      if (k !== null) {
        run = [block];
        runKind = k;
      } else out.push(block);
    }
  }
  flush();
  return out
    .join("\n\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/\u0000PASTE(\d+)\u0000/g, (_, i) => stash[+i]);
}
