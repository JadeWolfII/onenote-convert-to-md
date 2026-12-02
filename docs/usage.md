# Usage guide

How to run onenote-convert-to-md: setup, commands, the settings file
(`.onenote-convert-md.json`) with **all** options, and what the output looks
like. For the per-option detail see [settings.md](settings.md); for the Entra
app registration see [setup_entra_app.md](setup_entra_app.md); for the VS Code
extension see [vscode_extension.md](vscode_extension.md).

## Prerequisites

- **Node.js 22.18+** — the CLI runs the TypeScript sources directly, no build
  step, zero runtime dependencies.
- A **Microsoft Entra app registration** with the `Notes.Read` delegated
  permission and public-client (device-code) flow enabled — five minutes,
  step-by-step in [setup_entra_app.md](setup_entra_app.md). Its
  *Application (client) ID* is your `clientId`.

## Quick start

```bash
# from the repository root — note the `--` after `npm start`: without it npm
# swallows the arguments and the CLI never sees them
npm start -- list                                            # list your notebooks
npm start -- export --notebook Work --out ./export           # export one notebook
npm start -- export --all --out ./migration                  # export ALL notebooks
npm start -- export --config="~/onenote-convert-md.json"     # settings file in $HOME
```

`export` is the default command, so
`npm start -- --notebook Work --out ./export` works too. Both `--flag value`
and `--flag=value` forms are accepted, and a leading `~` in `--out`/`--config`
is expanded to your home directory (even inside quotes, where the shell does
not expand it).

On the first run the CLI prints a device-code sign-in message:

```
To sign in, use a web browser to open https://microsoft.com/devicelogin and enter code XXXXXXXX
```

Open the link, enter the code, sign in with your Microsoft account. The token
is cached in **`~/.onenote-convert-to-md/token.json`** (refresh token
included) — later runs are silent. Delete that file to sign in again.

The client id comes from `--client-id <id>` or the **`ONENOTE_CLIENT_ID`**
environment variable; a settings-file `clientId` also works (see below).

## Commands and CLI flags

| Command / flag | Meaning |
|---|---|
| `list` | print all notebooks (`name<TAB>id`) |
| `export` (default) | export a notebook |
| `--notebook, -n <name\|id>` | notebook to export (required unless `--all` / `all`) |
| `--out, -o <dir>` | output directory (default `./onenote-export`) |
| `--client-id <id>` | Entra app registration client id |
| `--all` | export every notebook into `<out>/<notebook>/` (batch) |
| `--dry-run` | print the manifest (pages/images/attachments with target paths) + diff vs. history; write nothing |
| `--on-conflict <policy>` | `skip` (default) / `overwrite` / `rename` for existing output files |
| `--sections <a,b,c>` | comma-separated section names/ids to export (default: all) |
| `--frontmatter` / `--no-frontmatter` | YAML frontmatter per page (default: on) |
| `--link-style <style>` | `relative` (default) / `wikilinks` — internal page link style |
| `--highlight-style <style>` | `mark` (default) / `color` — highlight rendering |
| `--config <path>` | settings file path (default: `.onenote-convert-md.json` in the cwd; `~` expanded) |
| `-h, --help` | usage summary |

All flags also accept the `--flag=value` form (e.g. `--out=./export`).
Every flag except `--config`/`--help` has a matching key in the settings file
(see the options table below) — CLI flags override the file.

## The settings file (config)

Instead of long flag lists, every option can live in a JSON settings file —
the **`.onenote-convert-md.json`** in the directory you run the CLI from
(this is the "config.json" of the tool). A ready-to-copy template with every
key at its default value ships as
[`onenote-convert-md.example.json`](../onenote-convert-md.example.json):

```bash
cp onenote-convert-md.example.json .onenote-convert-md.json   # then edit
```

- Default location: `.onenote-convert-md.json` in the **current working
  directory** (where you run the CLI from) — a file in `$HOME` is *not*
  picked up automatically. If absent, it is silently skipped.
- `--config <path>` (or `--config=<path>`) points at a different file,
  e.g. `--config="~/onenote-convert-md.json"` — a leading `~` is expanded by
  the CLI itself. A missing file at an **explicit** path is an error.
- **Precedence:** `CLI flag > settings file > environment variable > built-in
  default`. An empty `"clientId": ""` (as in the copied example) counts as
  *unset*, so it never shadows `ONENOTE_CLIENT_ID`.
- **Validation:** the file must be a JSON object. Invalid JSON, a non-object
  root, or a missing explicit file aborts with an error. Unknown keys and
  wrong-typed values print a `warning:` line and are ignored; the rest of
  the file still applies.

### All options

| Key | Type | Default | CLI equivalent | Meaning |
|---|---|---|---|---|
| `notebook` | string | — | `--notebook, -n` | notebook name or id to export |
| `outDir` | string | `./onenote-export` | `--out, -o` | output directory |
| `clientId` | string | `$ONENOTE_CLIENT_ID` | `--client-id` | Entra app registration client id (empty = unset) |
| `all` | boolean | `false` | `--all` | export all notebooks (batch) into `<outDir>/<notebook>/` |
| `sections` | string[] | all | `--sections` | only these sections (ids or names, case-insensitive; also inside section groups) |
| `frontmatter` | boolean | `true` | `--frontmatter` / `--no-frontmatter` | YAML frontmatter (`title`, `created`, `modified`, `tags`) per page |
| `importYamlProperties` | boolean | `true` | — | on re-export, keep YAML properties already present in the existing file |
| `noteNameAsTitle` | boolean | `true` | — | use the note name as the page's `#` H1 title |
| `linkStyle` | `"relative"` \| `"wikilinks"` | `"relative"` | `--link-style` | internal `onenote:` page links → relative `.md` links or `[[Page Title]]` |
| `highlightStyle` | `"mark"` \| `"color"` | `"mark"` | `--highlight-style` | highlights as `==text==`, or keep the color as `<mark style="background-color:…">` |
| `onConflict` | `"skip"` \| `"overwrite"` \| `"rename"` | `"skip"` | `--on-conflict` | what to do when an output file already exists (pages, images, attachments) |
| `dryRun` | boolean | `false` | `--dry-run` | manifest + diff report, writes nothing |

Per-option details and examples: [settings.md](settings.md).

## Output structure

```
<outDir>/
└── <Notebook>/
    └── <Section>/                  # section groups nest as subfolders
        ├── Page.md                 # one file per page, with YAML frontmatter
        ├── Parent page/            # pages with subpages get a folder…
        │   ├── Parent page.md      #   …containing the parent page itself
        │   └── Subpage.md
        ├── _images/                # page images: <page>_<n>.<ext>
        └── _attachments/           # file attachments, referenced under "## Attachments"
```

- Page files start with a YAML frontmatter block (`title`, `created`,
  `modified`, `tags`) unless `frontmatter: false`, then the `#` title
  (`noteNameAsTitle`) and the converted body.
- Internal links to other pages are rewritten per `linkStyle`
  (`relative` → `[Target](../Section/Target.md)`, `wikilinks` → `[[Target]]`).
- `--all` / `"all": true` writes each notebook to `<outDir>/<notebook name>/`
  with a per-notebook header and one combined summary.

## Examples

Export one notebook with flags only:

```bash
ONENOTE_CLIENT_ID=<id> npm start -- export --notebook Work --out ./export
```

Everything via the settings file (`.onenote-convert-md.json`):

```json
{
  "notebook": "Work",
  "outDir": "./export",
  "sections": ["General", "Projects"],
  "linkStyle": "wikilinks",
  "highlightStyle": "color"
}
```

Batch-migrate all notebooks:

```bash
npm start -- export --all --out ./migration
# or in the settings file: { "all": true, "outDir": "./migration" }
```

Preview a run without writing anything (manifest + diff vs. the previous
export's history file):

```bash
npm start -- export --notebook Work --dry-run
# or in the settings file: { "notebook": "Work", "dryRun": true }
```

Safe re-runs: each export writes `.onenote-export.json` (sha1 per output
file) into the notebook's output folder; the next run reports
`N added, N changed, N unchanged, N removed`. Existing files are kept
unless you opt in: `"onConflict": "overwrite"` (or `"rename"` for
`<name>-2.md` side-by-side).

## Reliability notes

- Graph API calls (including downloads) retry on `429`/`5xx` up to 8 times
  with visible backoff (respecting `Retry-After`).
- A page that fails is **skipped with a warning** and counted in the final
  summary (`N page(s) FAILED`) instead of aborting the whole export.
