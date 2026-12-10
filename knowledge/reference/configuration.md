# Configuration reference — settings file, CLI flags, env

AI-facing quick reference. Human-facing full doc: `docs/settings.md`;
copyable template: `onenote-convert-md.example.json` (repo root).

## Settings file

- Default path: `.onenote-convert-md.json` in the **cwd** (missing = skipped,
  no error). `--config <path>` overrides; a missing explicit path is an error.
- Loader/validator: `src/config.ts` (`loadConfigFile`). Invalid JSON or a
  non-object root → error. Unknown keys / wrong-typed values → warning on
  stderr, ignored.
- Precedence: **CLI flag > settings file > env var > built-in default**.
  `clientId: ""` (as in the example file) counts as unset.

## Keys (all optional; defaults in parentheses)

| Key | Type | Default | Notes |
|---|---|---|---|
| `notebook` | string | — | name or id; required unless `all` |
| `outDir` | string | `./onenote-export` | output dir |
| `clientId` | string | `$ONENOTE_CLIENT_ID` | Entra app registration |
| `all` | bool | `false` | batch: all notebooks into `<outDir>/<notebook>/` |
| `sections` | string[] | all | ids or names, case-insensitive, incl. inside groups |
| `frontmatter` | bool | `true` | YAML block per page (title/created/modified/tags) |
| `importYamlProperties` | bool | `true` | re-export keeps existing file's YAML props (managed keys recomputed) |
| `noteNameAsTitle` | bool | `true` | note name → `#` H1 unless body already has one |
| `linkStyle` | `relative`\|`wikilinks` | `relative` | onenote: page links → rel .md path / `[[Title]]` |
| `highlightStyle` | `mark`\|`color` | `mark` | `==text==` / `<mark style="background-color:…">` |
| `onConflict` | `skip`\|`overwrite`\|`rename` | `skip` | enforced in the write pass (plan #2 step 3, DONE) |
| `dryRun` | bool | `false` | enforced: manifest + diff, writes nothing (DONE) |
| `codeLanguageDetection` | `marked`\|`thorough`\|`aggressive`\|`off` | `marked` | ML language tag on code fences; `thorough` also tests whole plain-text segments (`src/code-lang.ts`) |
| `codeLanguageConfidence` | number 0–1 | `0.2` | min confidence for a tag; ≥ 0.5 recommended with `aggressive` |
| `outToSourceParent` | bool | `false` | `convert` only: .md into the parent of the source file's folder (`"convert"` group) |
| `downloadResources` | bool | `true` | `convert` only: download http(s) img/attachment resources into `_images`/`_attachments` (`"convert"` group; Graph URLs need clientId) |

## CLI flags

`list` | `export` (default) · `--notebook/-n` · `--out/-o` · `--client-id` ·
`--all` · `--config` · `--dry-run` · `--on-conflict` · `--sections` ·
`--frontmatter/--no-frontmatter` · `--link-style` · `--highlight-style` ·
`--code-language-detection` · `--code-language-confidence` · `--debug-source` ·
`--download-resources`/`--no-download-resources` (convert only) · `-h/--help`.
Both `--flag value` and `--flag=value` forms work (`src/args.ts`); `~` is
expanded for `--out` and `--config`. Via npm, always `npm start -- <args>` —
without `--` npm drops the args and the config file is never read (classic
"clientId not used" symptom).

## Wiring audit (2026-12-02, verified in code + tests)

File → `src/cli.ts` merge → core → test coverage:

| Key | Wired end-to-end | Where used |
|---|---|---|
| `notebook` | ✔ | `cli.ts` → `exportNotebook` (match by id/name) |
| `outDir` | ✔ | `cli.ts` → `ExportOptions.outDir` → `export.ts` |
| `clientId` | ✔ | `cli.ts` (`--client-id` > file > `ONENOTE_CLIENT_ID`) → `graph/auth.ts`; proven live: a fake id in the file reaches the device-code request |
| `all` | ✔ | `cli.ts` batch loop |
| `sections` | ✔ | `export.ts` `isSelected` (root + groups) · `export.test.ts` |
| `frontmatter` | ✔ | `export.ts` gate · `export.test.ts`/`frontmatter.test.ts` |
| `importYamlProperties` | ✔ | `export.ts` re-export import · `export.test.ts` |
| `noteNameAsTitle` | ✔ | `export.ts` H1 · `export.test.ts` |
| `linkStyle` | ✔ | `export.ts` `resolvePageLink` · `export.test.ts` |
| `highlightStyle` | ✔ | `export.ts` → `htmlToMd` · `export.test.ts`/`html-to-md.test.ts` |
| `onConflict` | ✔ (since 2026-12-02, plan #2 step 3) | `ExportOptions.onConflict` — resolved in the plan pass (links follow renames); CLI `--on-conflict` |
| `dryRun` | ✔ (since 2026-12-02) | `ExportOptions.dryRun` — manifest + diff, writes nothing; CLI `--dry-run` |

Also since 2026-12-02: `.onenote-export.json` history (sha1 per output file)
in each notebook dir + added/changed/unchanged/removed diff on re-export.

The VS Code extension does **not** read `.onenote-convert-md.json` — it uses
its own `onenoteConvert.*` settings (per plan #1).

## Env / paths

- `ONENOTE_CLIENT_ID` — client id fallback.
- Token cache: `~/.onenote-convert-to-md/token.json` (0600). Expired token →
  401; refresh needs the user's client id — ask the user to run the CLI once
  (or provide the id) before live Graph GETs.
