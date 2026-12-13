# Decisions (settled — do not re-litigate without new evidence)

Context: what was decided, why, what was rejected. Sources: journal
`knowledge/journal/`, `knowledge/plans/ROADMAP.md`.

## Code-language detection (`code-lang.ts`)

- **Scopes named `thorough` (default) / `marked` / `aggressive` / `off`**
  (2026-12-07). Old names `divs`/`blocks`/`all` were renamed and then
  dropped entirely (no aliases) because 0.1.3 never shipped. Rationale:
  `divs`/`blocks` leaked HTML implementation details to users.
- **`thorough` tests each plain-text chunk (one positioned div, split on
  `---`) as ONE model call**, with heading peeling and image/link-line
  peeling; chunks adjacent to a fence are skipped (user marked code there).
  Rejected: renderer-side heuristic (`isCodeDiv`, ≥60% code-token lines) —
  SQL-biased, missed one-fragment-per-line scripts.
- **Strict per-fence tagging**: adjacent untagged fences are never merged in
  the post-pass (user decision) — but *adjacent mono lines within one block*
  DO merge at render time (user decision 2026-12-07, Subscription parameter
  case). The two rules compose: render-time merge inside a block, strict
  tagging across blocks.
- **`sqlDialects` defaults OFF** — plain `sql`, because Obsidian and most
  renderers only highlight plain `sql` (user requirement).
- **Scope default `marked`, confidence default 0.2** (changed from
  `thorough` in 0.1.4, 2026-12-08 per user — safer for most users: only
  OneNote-marked code gets tagged, plain-text pastes are only inspected when
  `thorough` is selected explicitly. Confidence settled back at 0.2 after
  0.4/0.3 experiments the same day: model spreads over 54 classes, real code
  top-1 0.25–0.96, prose ≤ 0.05); ≥ 0.5 recommended for `aggressive`.
  `markdown` excluded by default (we convert TO Markdown).
- **Model = `@vscode/vscode-languagedetection`** (guesslang TF model bundled
  in the package; vendored-model variant infeasible — the published model is
  a TF graph, not portable data). ~28 ms per 5 KB snippet — not a bottleneck.

## HTML → Markdown rendering (`html-to-md.ts`)

- **Hand-written parser, zero deps** for the renderer; the only runtime dep
  in the project is the language-detection package.
- **OCR image alt → invisible HTML comment** `<!-- onenote-image-alt: … -->`
  on the image line (2026-12-07): search metadata stays in the raw file,
  never visible on the page. Alt classified as OCR when prefixed "Machine
  generated alternative text" OR multi-line OR >100 chars (real captions in
  the vault are ≤ 11 chars).
- **Web-pasted blocks (containing a `From <url>` cite) are emitted as raw
  HTML** between `<!-- onenote-web-paste: url -->` markers, sanitized
  (script/style blocks, `on*=` handlers, `javascript:` URLs stripped), so
  viewers render the original styling. Detection: `thorough`/`marked` skip
  these regions; `aggressive` still tests them (user's choice).
  Inside the raw HTML: full HTML4 entity set decoded; U+00A0 re-encoded as
  `&nbsp;`; **U+FFFC (OneNote soft line break) → `<br>`** (a plain newline
  collapses in rendered HTML); BOM dropped. Paste regions are stashed
  during `cleanup()` and skipped by `tidyProseEntities`.
- **Named entities**: full HTML 4.01 set in `NAMED_ENTITIES` (was 6);
  unknown entities pass through untouched.

## Export behavior (`export.ts`)

- **Image download failure falls back to an existing
  `_images/<page>_<n>.<ext>` file** for that slot (2026-12-07, Blbiny case) —
  a local picture that renders beats a dead authenticated Graph URL.
  Matched by slot index, not URL (Graph resource ids change between exports).
- Failed pages are skipped with a warning and counted, never abort the run.
- `debug.saveSourceHtmlFiles` writes `_source/<page>.html` per page for
  offline inspection; the `convert` command reuses those.

## Local offline files (`src/local/`, `local` command + extension import pickers)

- **Three input families, one renderer** (2026-12-12): `.mht`/`.mhtml` web
  archives, `.one` section files, `.onepkg` packages — all feed the same
  html-to-md/one-md renderers and the same `onConflict` policy. Output:
  `<out>/<fileBase>/`, `<out>/<sectionBase>/`, `<out>/<pkgBase>/<sectionBase>/`.
- **Modern `.one`/`.onetoc2` are MS-ONESTORE revision stores, NOT OLE/CFB**
  (magic `E4525C7B-…`), and their object data chunks are **NOT compressed** —
  the `0x80000000` leader is the ObjectSpaceObjectStreamHeader (Count=0,
  OsidStreamNotPresent). Parser ported from MIT-licensed bonzewu/onenote.
  Encrypted sections and OneDrive FSSHTTPB files fail with a clear error.
- **`.onepkg` = Microsoft Cabinet (MSCF)**. Real files use **LZX** (window
  2^18 in the wild), so `local/lzx.ts` is a decoder ported from libarchive's
  BSD-2-licensed `archive_read_support_format_cab.c` (npm options were junk or
  GPL). LZX specifics that matter: window persists across CFDATA blocks,
  blocks may span CFDATA boundaries, bit cache resets byte-aligned per
  CFDATA. Stored + MSZIP (per-block "CK" + raw deflate) also supported;
  Quantum and multi-part cabinets → clear error. Spec PDFs stay in gitignored
  `knowledge/temp/` (Microsoft Open Specs license); links in
  `knowledge/reference/microsoft-open-specs.md`.
- **Attachments render hoisted**: inline `[name](#attachments)` cross-links
  plus a trailing deduped `## Attachments` section — same shape as the
  Graph export (2026-12-12).
- **Tests never read gitignored sample files** (2026-12-13, user code-review):
  synthetic cabinets/LZX streams are built in-test; `knowledge/temp/` is
  scratch only.

## Conflict policy (`onConflict`)

- **Policies: `skip` (default) / `overwrite` / `rename` / `update`**
  (2026-12-13). `update` = cp -u semantics: overwrite an existing output file
  only when the source is strictly newer (equal → skip). Source timestamp
  per source kind: file mtime for local imports (`.mht`/`.one`/`.onepkg` via
  `LocalOneOptions.sourceMtime`), Graph `lastModifiedDateTime` for exported
  pages. Assets (downloaded images/attachments) have no source timestamp →
  under `update` they are conservatively skipped.

## Config / CLI

- **Settings file grouped** into `auth`/`export`/`format`/`debug`/`convert`;
  legacy flat form still parses; `debugSource` → `debug.saveSourceHtmlFiles`
  warns "moved". Internal `ConfigFile` stays flat; CLI flags stay flat.
- **`convert` subcommand works fully offline** (no client id), keeps
  original image/attachment URLs, `convert.outToSourceParent` writes next to
  `_source/`. Precedence: `--out` > toggle > `outDir` > next to source.
- Version numbers = **VS Code extension releases**; CLI rides along. Root
  `package.json` version left alone.

## Process

- No git operations by the agent (user handles commits/pushes); no publishes
  without explicit go-ahead; scratch files in `knowledge/temp/` (gitignored).
- Journal updated after meaningful work; ROADMAP updated in the same session
  when a plan changes status.
- **Architecture docs are updated in the same session as the change**: after
  every major architecture change (new module/subsystem, changed data flow,
  new input format, new policy), refresh `application_structure.md` /
  `decisions.md` here — never leave them stale.
