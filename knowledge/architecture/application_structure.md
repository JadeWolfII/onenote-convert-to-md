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

## Modules (`src/`)

| Module | Lines | Role |
|---|---|---|
| `graph/client.ts` | 179 | Graph REST client; retries with backoff on 429/5xx (respects `Retry-After`), resource downloads |
| `graph/auth.ts` | 132 | Device-code sign-in; token cached in `~/.onenote-convert-to-md/token.json` (shared with the extension) |
| `export.ts` | 857 | `exportNotebook`/`exportNotebooks`: tree building, per-section `_images/`/`_attachments/`, conflict policy, dry-run manifest, `.onenote-export.json` history + diff, page filter, debug `_source/` dumps, image-download fallback to existing slot files |
| `html-to-md.ts` | 1076 | The converter core: hand-written HTML parser (`parseHtml`), renderer (`render`/`renderChildren`), `cleanup()` post-pass. Handles mono code blocks (adjacent ones merge into one fence), web-paste raw HTML regions, OCR alt comments, lists/tables/callouts/OMML |
| `code-lang.ts` | 545 | Async post-pass: `@vscode/vscode-languagedetection` (VS Code's own model, bundled, ~1.8 MB, the only runtime dep) tags fences. Scopes `thorough` (default)/`marked`/`aggressive`/`off`; also `tidyProseEntities`, SQL sub-dialect refinement |
| `config.ts` | 259 | Settings file (`.onenote-convert-md.json`): grouped schema (`auth`/`export`/`format`/`debug`/`convert`), legacy flat form accepted, warnings for unknown/mistyped keys |
| `args.ts` / `cli.ts` | 138/253 | CLI parsing (`--flag value` and `--flag=value`), `list`/`export`/`convert` commands, help text, enum validation |
| `local-convert.ts` | 116 | Offline single-note conversion (see above) + `resolveConvertOutFile` |
| `frontmatter.ts` | 50 | YAML frontmatter block (title/created/modified/tags) |
| `filetype.ts` | 99 | Extension sniffing from magic bytes/content-type |
| `sanitize.ts` | 41 | Filename sanitizing |
| `model.ts` | 39 | OneNote model types |

## VS Code extension (`vscode-extension/`)

Thin UI wiring over the same core (`../src`): `extension.ts` (commands:
Export/Dry-run/Filter, sign-in, progress + cancellation, conflict
QuickPick, history diff in output channel), `notebookTree.ts` (sidebar
tree with checkboxes), `api.ts` (shared token cache). Packaged with
`npm run package` (vsce) → `onenote-convert-to-md-<version>.vsix`.
Known gap: the .vsix does not bundle the language-detection model files,
so inside the extension detection degrades to bare fences (one-time
warning); the two code-language settings are not yet exposed there.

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
