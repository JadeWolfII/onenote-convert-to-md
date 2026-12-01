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
| `onConflict` | `skip`\|`overwrite`\|`rename` | `skip` | validated; core enforcement = plan #2 step 3 (not yet) |
| `dryRun` | bool | `false` | validated; core enforcement = plan #2 step 3 (not yet) |

## CLI flags

`list` | `export` (default) · `--notebook/-n` · `--out/-o` · `--client-id` ·
`--all` · `--config` · `-h/--help` (prints key list).

## Env / paths

- `ONENOTE_CLIENT_ID` — client id fallback.
- Token cache: `~/.onenote-convert-to-md/token.json` (0600). Expired token →
  401; refresh needs the user's client id — ask the user to run the CLI once
  (or provide the id) before live Graph GETs.
