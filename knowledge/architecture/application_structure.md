# Application structure

Module map and data flow of onenote-convert-to-md (CLI core + VS Code
extension). Human-facing docs live in `docs/`; this is the agent-facing map.

## Pipeline (per page)

```
Graph API ──► export.ts ──► html-to-md.ts ──► code-lang.ts ──► frontmatter.ts ──► .md file
                │                │                │
                │                │                └─ detectCodeLanguages():
                │                │                   ML tag on bare fences +
                │                │                   whole plain-text chunks
                │                └─ htmlToMd(): OneNote HTML → Markdown
                │                   (hand-written parser, no deps)
                └─ images/attachments downloaded here first,
                   so htmlToMd's resolvers can rewrite src/href
```

`local-convert.ts` runs the same per-page pipeline minus Graph:
`convertSourceHtml(html)` = htmlToMd (no resolvers) → code-lang → title →
frontmatter. Used by the offline `convert` CLI command.

## Offline `local` pipeline (no sign-in)

```
.mht/.mhtml ──► local/mht.ts ──────┐
.one ─────────► local/one-store.ts ──┼─► local/one-doc.ts ─► local/one-md.ts ─► .md + _images/_attachments
.onepkg ──────► local/cab.ts + local/lzx.ts (unpack in memory) ──┘         (attachments hoisted to a trailing "## Attachments")
```

- `.mht`: multipart MIME parsed in `local/mht.ts`, pages split on the 20 pt
  title paragraphs → `<out>/<fileBase>/<page>.md`
- `.one`: MS-ONESTORE revision store (`local/one-store.ts` + `one-propset.ts`),
  object graph walked in `one-doc.ts`, rendered by `one-md.ts` →
  `<out>/<sectionBase>/<page>.md`
- `.onepkg`: Microsoft Cabinet (`local/cab.ts`: stored/MSZIP/LZX;
  `local/lzx.ts` = LZX decoder ported from libarchive's BSD-2 cab reader)
  unpacked in memory, each contained `.one` converted via the shared
  `convertOneData()` → `<out>/<pkgBase>/<sectionBase>/<page>.md`
- All three reuse the same renderer and the same `onConflict` policy
  (`resources.ts`; `"update"` compares the source file mtime).

## Modules (`src/`)

| Module | Lines | Role |
|---|---|---|
| `graph/client.ts` | 184 | Graph REST client; retries with backoff on 429/5xx (respects `Retry-After`), resource downloads |
| `graph/auth.ts` | 132 | Device-code sign-in; token cached in `~/.onenote-convert-to-md/token.json` (shared with the extension) |
| `export.ts` | 843 | `exportNotebook`/`exportNotebooks`: tree building, per-section `_images/`/`_attachments/`, conflict policy, dry-run manifest, `.onenote-export.json` history + diff, page filter, debug `_source/` dumps, image-download fallback to existing slot files |
| `html-to-md/` (barrel `html-to-md.ts`) | 1290 total | The converter core: hand-written HTML parser (`parseHtml`), renderer (`render`/`renderChildren`), `cleanup()` post-pass. Handles mono code blocks (adjacent ones merge into one fence), web-paste raw HTML regions, OCR alt comments, lists/tables/callouts/OMML |
| `code-lang.ts` | 575 | Async post-pass: `@vscode/vscode-languagedetection` (VS Code's own model, bundled, ~1.8 MB, the only runtime dep) tags fences. Scopes `thorough` (default)/`marked`/`aggressive`/`off`; also `tidyProseEntities`, SQL sub-dialect refinement |
| `config.ts` | 269 | Settings file (`.onenote-convert-md.json`): grouped schema (`auth`/`export`/`format`/`debug`/`convert`), legacy flat form accepted, warnings for unknown/mistyped keys |
| `args.ts` / `cli.ts` | 152/391 | CLI parsing (`--flag value` and `--flag=value`), `list`/`export`/`convert`/`local` commands, help text, enum validation |
| `local-convert.ts` | 203 | Offline single-note conversion (see above) + `resolveConvertOutFile` |
| `resources.ts` | 273 | Resource downloads + `resolveConflict(absFile, policy, sourceMtimeMs?)` — the `onConflict` policy incl. `"update"` (cp -u) |
| `local/mht.ts` | 448 | `.mht`/`.mhtml` multipart parser + page split + per-page convert (see above) |
| `local/one-store.ts` | 735 | MS-ONESTORE reader: header, transaction log, node lists, revision manifests, object declarations, FileDataStore (+ legacy container helpers in `onestore.ts`, 213) |
| `local/one-propset.ts` | 259 | ObjectSpaceObjectPropSet / PropertySet decode (object data is NOT compressed) |
| `local/one-doc.ts` / `one-model.ts` / `one-md.ts` | 606/107/422 | section → page-series → page object-graph walk → content model → GFM Markdown + assets |
| `local/one.ts` / `onepkg.ts` | 109/77 | `convertOneFile`/`convertOneData`/`collectOneFiles`, `convertOnepkgFile`/`collectOnepkgFiles` |
| `local/cab.ts` / `lzx.ts` | 179/649 | MSCF cabinet parser (stored/MSZIP/LZX) + LZX decoder (libarchive port, BSD-2) for `.onepkg` |
| `frontmatter.ts` | 50 | YAML frontmatter block (title/created/modified/tags) |
| `filetype.ts` | 99 | Extension sniffing from magic bytes/content-type |
| `sanitize.ts` | 41 | Filename sanitizing |
| `model.ts` | 39 | OneNote model types |

## VS Code extension (`vscode-extension/`)

Thin UI wiring over the same core (`../src`): `extension.ts` (510) —
commands: Export/Dry-run/Filter, sign-in, **Import local file(s)/folder…**
(offline `.mht`/`.mhtml`/`.one`/`.onepkg` via `src/local/`), progress +
cancellation, conflict QuickPick (skip/overwrite/rename/update), history
diff in the output channel; `notebookTree.ts` (189, sidebar tree with
checkboxes), `api.ts` (65, shared token cache). Packaged with
`npm run package` (vsce) → `onenote-convert-to-md-<version>.vsix`
(the language-detection model files ARE bundled in the .vsix).

## Invariants worth keeping

- `htmlToMd()` stays **synchronous and dependency-free**; all ML/async work
  lives in the `code-lang.ts` post-pass (best-effort, warn-once on model
  load failure).
- Internal `ConfigFile` stays flat; only the file schema is grouped.
- CLI flags map onto the same options as settings keys; CLI > file > defaults.
- Fences from different positioned blocks (`---`-separated) are tagged
  strictly individually; merging happens only at render time within one
  container block (adjacent mono runs).
- Raw web-paste regions (`<!-- onenote-web-paste: … -->` … `<!-- /onenote-web-paste -->`)
  are opaque to cleanup, tidy and code detection (thorough/marked).
