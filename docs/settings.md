# Settings file and CLI options

All export options can be set in a JSON **settings file** instead of long
CLI flag lists. This document is the full reference; the CLI's `--help`
output shows a summary.

## Where the settings file lives

- Default: **`.onenote-convert-md.json`** in the current working directory
  (the directory you run the CLI from). If it is not there, it is simply
  skipped — no error.
- Custom path: `--config <path>`. A missing file at an explicit path **is**
  an error.
- A ready-to-copy template with every key at its default value:
  [`../onenote-convert-md.example.json`](../onenote-convert-md.example.json).
  Copy it to `.onenote-convert-md.json` and edit:

  ```bash
  cp onenote-convert-md.example.json .onenote-convert-md.json
  ```

## Precedence

```
CLI flag  >  settings file  >  environment variable  >  built-in default
```

- `clientId` specifically: `--client-id` > `clientId` in the file >
  `ONENOTE_CLIENT_ID` env var. An empty string (`""`, e.g. copied from the
  example file) counts as *unset*.
- `--config` itself is only a CLI flag (the file cannot point to itself).

## Validation

- The file must contain a JSON **object** at the top level; invalid JSON or a
  non-object root aborts with an error naming the file.
- **Unknown keys** and **wrong-typed values** are reported as warnings on
  stderr and ignored (the rest of the file still applies):

  ```
  warning: .onenote-convert-md.json: unknown setting "bogus" — ignored
  warning: .onenote-convert-md.json: "linkStyle" must be one of relative | wikilinks — ignored
  ```

## CLI flags

| Flag | Config key | Meaning |
|---|---|---|
| `--notebook, -n <name\|id>` | `notebook` | notebook to export (required unless `--all`) |
| `--out, -o <dir>` | `outDir` | output directory (default `./onenote-export`) |
| `--client-id <id>` | `clientId` | Entra app registration client id |
| `--all` | `all` | export **all** notebooks (batch) into `<out>/<notebook>/` |
| `--dry-run` | `dryRun` | manifest + diff report, write nothing |
| `--on-conflict <policy>` | `onConflict` | `skip` \| `overwrite` \| `rename` for existing files |
| `--sections <a,b,c>` | `sections` | comma-separated section names/ids to export (default: all) |
| `--frontmatter` / `--no-frontmatter` | `frontmatter` | YAML frontmatter per page (default: on) |
| `--link-style <style>` | `linkStyle` | `relative` \| `wikilinks` |
| `--highlight-style <style>` | `highlightStyle` | `mark` \| `color` |
| `--config <path>` | — | settings file location (a leading `~` is expanded by the CLI) |
| `-h, --help` | — | usage summary |

Commands: `list` (print notebooks), `export` (default when omitted). All flags
accept both `--flag value` and `--flag=value`; via npm always put `--` after
`npm start` so the arguments reach the CLI (`npm start -- export …`).

## Settings reference

| Key | Type | Default | Meaning |
|---|---|---|---|
| `notebook` | string | — | notebook name or id to export |
| `outDir` | string | `./onenote-export` | output directory |
| `clientId` | string | `$ONENOTE_CLIENT_ID` | Entra app registration client id (empty = unset) |
| `all` | boolean | `false` | batch: export every notebook |
| `sections` | string[] | all | only export these sections (ids or display names, case-insensitive; applies inside section groups too) |
| `frontmatter` | boolean | `true` | write a YAML frontmatter block per page |
| `importYamlProperties` | boolean | `true` | on re-export, keep YAML properties of the existing file |
| `noteNameAsTitle` | boolean | `true` | use the note name as the page's `#` title |
| `linkStyle` | `"relative"` \| `"wikilinks"` | `"relative"` | how internal `onenote:` page links are rewritten |
| `highlightStyle` | `"mark"` \| `"color"` | `"mark"` | how OneNote highlights are rendered |
| `onConflict` | `"skip"` \| `"overwrite"` \| `"rename"` | `"skip"` | what to do when an output file already exists |
| `dryRun` | boolean | `false` | report what would be exported (manifest + diff), write nothing |

### `frontmatter` (default `true`)

Every page file starts with a YAML block:

```yaml
---
title: "Meeting notes"
created: "2024-01-02T03:04:05Z"
modified: "2024-06-07T08:09:10Z"
tags: ["important", "question"]
---
```

- `title` — the OneNote page title; `created`/`modified` — the page's Graph
  timestamps; `tags` — OneNote note tags found in the page HTML (`data-tag`
  values; to-do checkboxes are not tags).
- Strings are double-quoted and escaped, so titles with `"` or `\` are safe.
- `false` exports the old format (no YAML block).

### `importYamlProperties` (default `true`)

When a page is re-exported over an **existing** `.md` file that already has a
frontmatter block, the properties already present are **kept** — e.g. keys you
added by hand in Obsidian (`status: done`, `priority: 3`) survive the
re-export. The exporter's own keys (`title`, `created`, `modified`, `tags`)
are recomputed from OneNote and win on conflict. Values are re-emitted exactly
as they were parsed, so arrays and quoted strings round-trip untouched.
Set to `false` to always write a fresh frontmatter block.

### `noteNameAsTitle` (default `true`)

The page's `#` heading is set to the OneNote note name — unless the page body
already starts with a heading (OneNote sometimes renders the title into the
body itself; then it is kept as-is). `false` never adds a title heading.

### `linkStyle` (default `"relative"`)

Internal links to other OneNote pages (`onenote:…page-id={…}…` hrefs) are
resolved against the exported page tree:

- `"relative"` — `[Target page](../Beta/Target%20page.md)` (percent-encoded
  relative path to the target's .md file; a page with subpages links to its
  same-named file inside its folder, e.g. `../Beta/Parent/Parent.md`)
- `"wikilinks"` — `[[Target page]]`, or `[[Target page|click here]]` when the
  link text differs from the title (Obsidian-style)

Links that cannot be mapped to an exported page, and ordinary web links, are
left unchanged.

### `highlightStyle` (default `"mark"`)

- `"mark"` — `==highlighted text==`
- `"color"` — keeps the actual highlight color:
  `<mark style="background-color:#FFFF00">highlighted text</mark>`

(Backgrounded note *boxes* are always rendered as `> [!NOTE]` callouts,
independent of this setting.)

### `sections`

```json
"sections": ["General", "Archive"]
```

Only the listed sections are exported — matched by id **or** display name,
case-insensitive, including sections inside section groups. Output folders
for everything else are not created. Omit the key (or use `[]`) for all
sections.

### `all`

`true` (or `--all`) exports every notebook the signed-in account can read,
sequentially, each into `<outDir>/<notebook name>/`, with a per-notebook
progress header and one combined summary at the end.

### `onConflict` (default `"skip"`)

What happens when an output file already exists on disk (re-export):

- `"skip"` — keep the existing file untouched, report it as
  `skipped (exists)` (CLI flag `--on-conflict skip`)
- `"overwrite"` — rewrite it (with `importYamlProperties`, YAML properties
  you added by hand are still preserved)
- `"rename"` — write next to it as `<name>-2<ext>`, `<name>-3<ext>`, … and
  point internal links at the new file

Applies to page `.md` files as well as `_images/` / `_attachments/` files.

### `dryRun` (default `false`)

`true` (or `--dry-run`) writes **nothing** — not even the output directory.
Instead the CLI prints the manifest (every page, image and attachment that
would be exported, with its target path) and, when a previous export history
exists, the diff against it. Page HTML is still fetched (read-only) so the
manifest is accurate; resources are not downloaded.

### Export history (`.onenote-export.json`)

Every non-dry-run export writes `.onenote-export.json` into the notebook's
output directory: notebook id/name, timestamp, and a sha1 per output file.
The next export (or dry run) diffs against it and reports
`N added, N changed, N unchanged, N removed` — so re-runs are auditable.

## Examples

Minimal — export one notebook with defaults:

```json
{ "notebook": "Work", "outDir": "./export" }
```

Obsidian-flavored — wikilinks, colored highlights, keep hand-edited YAML
properties on re-export:

```json
{
  "notebook": "Work",
  "outDir": "./vault/OneNote",
  "linkStyle": "wikilinks",
  "highlightStyle": "color",
  "importYamlProperties": true
}
```

Batch migration of everything:

```json
{ "all": true, "outDir": "./migration" }
```
