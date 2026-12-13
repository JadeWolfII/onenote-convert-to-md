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

## File layout — settings are grouped by category

Keys live inside category groups (see the example file):

```json
{
  "auth":    { "clientId": "…" },
  "export":  { "notebook": "…", "all": false, "outDir": "./onenote-export",
               "sections": [], "onConflict": "skip", "dryRun": false },
  "format":  { "frontmatter": true, "noteNameAsTitle": true, "importYamlProperties": true,
               "linkStyle": "relative", "highlightStyle": "mark",
               "codeLanguageDetection": "marked", "codeLanguageConfidence": 0.2,
               "codeLanguageExclude": ["markdown"] },
  "debug":   { "saveSourceHtmlFiles": false },
  "convert": { "outToSourceParent": false, "downloadResources": true }
}
```

The reference tables below name keys as `group.key`. The old **flat** form
(keys at the top level, no groups) still works; the renamed
`"debugSource": …` additionally prints a warning pointing to
`"debug": { "saveSourceHtmlFiles": … }`.

## Precedence

```
CLI flag  >  settings file  >  environment variable  >  built-in default
```

- `auth.clientId` specifically: `--client-id` > `auth.clientId` in the file >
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
| `--notebook, -n <name\|id>` | `export.notebook` | notebook to export (required unless `--all`) |
| `--out, -o <dir>` | `export.outDir` | output directory (default `./onenote-export`) |
| `--client-id <id>` | `auth.clientId` | Entra app registration client id |
| `--all` | `export.all` | export **all** notebooks (batch) into `<out>/<notebook>/` |
| `--dry-run` | `export.dryRun` | manifest + diff report, write nothing |
| `--on-conflict <policy>` | `export.onConflict` | `skip` \| `overwrite` \| `rename` \| `update` (overwrite only when the source is newer) for existing files |
| `--sections <a,b,c>` | `export.sections` | comma-separated section names/ids to export (default: all) |
| `--frontmatter` / `--no-frontmatter` | `format.frontmatter` | YAML frontmatter per page (default: on) |
| `--link-style <style>` | `format.linkStyle` | `relative` \| `wikilinks` |
| `--highlight-style <style>` | `format.highlightStyle` | `mark` \| `color` |
| `--code-language-detection <scope>` | `format.codeLanguageDetection` | `thorough` \| `marked` \| `aggressive` \| `off` |
| `--code-language-confidence <0–1>` | `format.codeLanguageConfidence` | minimum confidence for a language tag (default `0.2`) |
| `--code-language-exclude <a,b>` | `format.codeLanguageExclude` | comma-separated languages never tagged (default: `markdown`) |
| `--sql-dialects` / `--no-sql-dialects` | `format.sqlDialects` | refine `sql` fences to `plsql`/`tsql`/… (default: off — plain `sql`) |
| `--debug-source` | `debug.saveSourceHtmlFiles` | also save raw OneNote HTML per page to `_source/` (default: off) |
| `--config <path>` | — | settings file location (a leading `~` is expanded by the CLI) |
| `-h, --help` | — | usage summary |

Commands: `list` (print notebooks), `export` (default when omitted). All flags
accept both `--flag value` and `--flag=value`; via npm always put `--` after
`npm start` so the arguments reach the CLI (`npm start -- export …`).

## Settings reference

| Key | Type | Default | Meaning |
|---|---|---|---|
| `export.notebook` | string | — | notebook name or id to export |
| `export.outDir` | string | `./onenote-export` | output directory |
| `auth.clientId` | string | `$ONENOTE_CLIENT_ID` | Entra app registration client id (empty = unset) |
| `export.all` | boolean | `false` | batch: export every notebook |
| `export.sections` | string[] | all | only export these sections (ids or display names, case-insensitive; applies inside section groups too) |
| `format.frontmatter` | boolean | `true` | write a YAML frontmatter block per page |
| `format.importYamlProperties` | boolean | `true` | on re-export, keep YAML properties of the existing file |
| `format.noteNameAsTitle` | boolean | `true` | use the note name as the page's `#` title |
| `format.linkStyle` | `"relative"` \| `"wikilinks"` | `"relative"` | how internal `onenote:` page links are rewritten |
| `format.highlightStyle` | `"mark"` \| `"color"` | `"mark"` | how OneNote highlights are rendered |
| `export.onConflict` | `"skip"` \| `"overwrite"` \| `"rename"` | `"skip"` | what to do when an output file already exists |
| `export.dryRun` | boolean | `false` | report what would be exported (manifest + diff), write nothing |
| `format.codeLanguageDetection` | `"marked"` \| `"thorough"` \| `"aggressive"` \| `"off"` | `"marked"` | tag code blocks with the detected language (`"aggressive"` = experimental, not recommended) |
| `format.codeLanguageConfidence` | number 0–1 | `0.2` | minimum detection confidence for a language tag |
| `format.codeLanguageExclude` | string[] | `["markdown"]` | languages never tagged (model ids or fence tags); `[]` re-enables all |
| `format.sqlDialects` | boolean | `false` | refine `sql` fences to sub-dialect tags (`plsql`/`tsql`/…) — off by default because Obsidian only highlights plain `sql` |
| `debug.saveSourceHtmlFiles` | boolean or 1/0 | `false` | save each page's raw OneNote HTML to `<pageDir>/_source/<page>.html` |
| `convert.outToSourceParent` | boolean | `false` | `convert` only: write the .md into the parent folder of the source file's folder (next to `_source/`) |
| `convert.downloadResources` | boolean | `true` | `convert` only: download img/attachment resources with an http(s) src/href into `_images/`/`_attachments/` next to the output .md and rewrite the links (Graph URLs need a client id; internet URLs download directly) |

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

### `codeLanguageDetection` (default `"marked"`)

Code pasted into OneNote comes through as `<pre>` blocks or monospace-font
spans (Consolas etc.); both are rendered as fenced code blocks. Plain-font
pasted code (a whole positioned `<div>` of `<p>` lines — e.g. a full script)
stays plain text after rendering. The **language tag** (```` ```sql ````,
```` ```python ````, ```` ```csharp ```` …) is added in an async post-pass
using Microsoft's language-detection model (the same one VS Code uses, via
the `@vscode/vscode-languagedetection` package — the project's only runtime
dependency):

- `"marked"` (default) — tag only the fences the renderer identified from
  the OneNote markup (monospace-font blocks / `<pre>`); plain text is never
  inspected
- `"thorough"` — tag the renderer-identified fences **plus** every
  plain-text chunk tested as a **single snippet**. A chunk is one positioned
  div in the source HTML, delimited by `---` separators in the rendered
  Markdown (a leading page-title heading is peeled off first); blank lines
  inside a paste are kept, so a multi-section script stays one fence. Text
  directly adjacent to an existing fence is left alone — the user already
  marked code there, the rest of that div is prose
- `"aggressive"` — **experimental, not recommended**: additionally tests **every**
  plain paragraph split on blank lines (guarded only by the size gate +
  confidence). Use a higher `codeLanguageConfidence` here (≥ 0.5), because
  prose false positives are the main risk; expect to tune per note
- `"off"` — leave fences bare

Each fence is tagged strictly on its own — adjacent untagged fences are
**not** merged, even when OneNote delivered one paste as several positioned
blocks (separated by `---`); each becomes its own tagged fence.

When `format.sqlDialects` is `true` (default `false`) and the model answers
`sql`, a keyword pass refines the tag to a dialect — `plsql` (Oracle:
`varchar2`, `:=`, `FUNCTION … RETURN`, `DBMS_*`…), `tsql` (SQL Server:
`EXEC sp_*`, `DECLARE @x`, `OPENJSON`, `NVARCHAR`…), `psql`, `mysql`,
`sqlite` — requiring at least two distinct signals so a single stray keyword
cannot flip the tag; otherwise the fence stays plain `sql`. Default off
because Obsidian (and most renderers) only highlight plain `sql`.

### `codeLanguageConfidence` (default `0.2`)

Minimum confidence (0–1) for the model's top candidate to be tagged. The
model spreads probability over 54 languages, so real code's top-1 typically
measures 0.25–0.96 while prose stays ≤ ~0.05 — 0.2 is calibrated to keep
both sides safe. Snippets below ~3 lines / ~40 chars are never tagged (too
unreliable to guess).

### `codeLanguageExclude` (default `["markdown"]`)

Languages that never get a tag — matched against both the model's language id
and the resulting fence tag, case-insensitive. `markdown` is excluded by
default: this tool converts **to** Markdown, so a `markdown` tag is never
useful, and the model tends to misread image/link-only blocks
(`![...](...)` lines) as Markdown. Set `[]` to tag everything.

### `debug.saveSourceHtmlFiles` (default `false`, accepts `1`/`0`)

Debug mode: besides the Markdown, each page's **raw OneNote HTML** (the
unmodified Graph page-content response) is written to
`<pageDir>/_source/<page>.html` — next to `_images/` and `_attachments/`.
Useful to inspect the real source when the exported Markdown looks wrong.
Dry-run lists the planned `_source/*.html` files in the manifest (kind
`source`) without writing anything.

### `convert.outToSourceParent` (default `false`) — `convert` only

When `true`, the `convert` command writes `<base>.md` into the **parent
folder of the source file's folder** — a `_source/<page>.html` therefore
lands next to `_source/`, i.e. where the original note's .md belongs in a
full export. Precedence: an explicit `--out` wins over this toggle, the
toggle wins over `outDir`; without either, the .md goes next to the source
file.

### `convert.downloadResources` (default `true`) — `convert` only

When `true`, the `convert` command downloads every image (`<img src>`) and
file attachment (`<object data-attachment>` / resource link) whose URL is
http(s) into `_images/<page>_<n>.<ext>` / `_attachments/<name>` next to the
output .md and rewrites the Markdown links to the local files. Plain
internet URLs are fetched directly; Graph resource URLs
(`graph.microsoft.com/…/onenote/resources/…`) go through the authenticated
client and need a client id — without one (or on a failed download) the
original URL is kept with a warning. `onenote:` and other non-http
references are never downloaded. Set `false` (or pass
`--no-download-resources`) to keep the original src/href always.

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
