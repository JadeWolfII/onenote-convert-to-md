# Plan: Local OneNote file support (local-onenote-files)

Status: DRAFT — proposed 2026-12-03 (user request: "the converter should
also process locally saved OneNote files").

## Overview

Extend the converter so it can process OneNote files saved locally on disk
— no Microsoft Graph sign-in required. OneNote's "Save As" and its backup
folder produce two realistic formats:

- **`.mht` / `.mhtml`** — OneNote "Web archive" export: a multipart MIME
  container holding the page HTML plus embedded images. The HTML is the
  same OneNote-flavored HTML the Graph `pages/{id}/content` endpoint
  returns, so the existing `src/html-to-md.ts` pipeline applies almost
  unchanged.
- **`.one`** — OneNote section file (also what OneNote's automatic backup
  folder stores, and what "Save As → OneNote" produces per page): an OLE
  compound file (CFB) containing the native OneNote XML document plus
  binary streams for images/attachments. Needs a dedicated OneNote-XML →
  Markdown mapper (different element model from the Graph HTML).

New CLI surface: `onenote-convert-to-md local <file|dir> [--out <dir>]`,
sharing the existing output conventions (per-section folders, `_images/`,
`_attachments/`, frontmatter, `onConflict`, sanitized names). The VS Code
extension gets an "Import local file…" command as a later step.

## Step-by-step

1. **Spike / format research.** Collect real samples from the user (export
   one page as `.mht` and as `.one`; copy one `.one` from the backup
   folder). Inspect: MIME structure of the `.mht`; OLE stream layout of the
   `.one` (via a CFB reader) — where the OneNote XML lives, how images and
   attachments are referenced/stored. Record findings in
   `knowledge/reference/local-onenote-formats.md`.
2. **CLI surface.** Add a `local` subcommand to `src/cli.ts` / `src/args.ts`:
   `local <path> [--out <dir>] [--on-conflict …] [--frontmatter …]` where
   `<path>` is a `.mht`/`.mhtml`/`.one` file or a directory (all supported
   files inside, recursively). No client id / token needed for this path.
3. **`.mht` importer** (`src/local/mht.ts`): hand-rolled multipart MIME
   parser (split on boundary, decode quoted-printable/base64 parts), pick
   the `text/html` part, extract image/attachment parts into the output
   `_images/` / `_attachments/`, then run the existing
   `html-to-md.ts` + link rewriting.
4. **`.one` importer** (`src/local/one.ts`): read the OLE container (npm
   `cfb` — small, pure-JS; hand-rolling CFB is error-prone), locate the
   OneNote XML stream, parse it, and map the OneNote XML element model
   (`Page`, `Outline`, `OE`/`T` runs with CDATA text, `List`, `Table`,
   image/attachment references) to Markdown in a new
   `src/local/one-xml-to-md.ts`; export referenced binary streams to
   `_images/` / `_attachments/` (extension sniffed via existing
   `src/filetype.ts`).
5. **Shared writer.** Factor the "write page markdown + assets + conflict
   policy" part of `src/export.ts` into a reusable module so the Graph and
   local paths produce identical trees.
6. **Tests** (`node:test`): `.mht` parsing fixtures (multipart edge cases),
   OneNote-XML → MD mapping fixtures (headings, lists, tables, bold/italic,
   images, attachments), filename sanitization reuse. Include one scrubbed
   real `.one` sample as a fixture if the user provides one.
7. **VS Code extension:** "OneNote: Import local file…" command + file
   picker, reusing the local importers; show in history/diff like exports.
8. **Docs:** `docs/local_files.md` (which formats, how to produce them in
   OneNote, examples), linked from README and `docs/usage.md`; `--help`
   text updated.

## Challenges and how to address them

- **`.one` is an OLE compound file with a version-dependent layout** —
  validate against real files from the user's OneNote version first
  (spike step 1); fail with a clear "unsupported/corrupt .one" error
  instead of crashing.
- **OneNote XML ≠ Graph HTML** — different element model (runs with CDATA,
  `QuickStyleDef`s, `Position`/`Size` layout hints to ignore). Build a
  separate mapper; don't force it through `html-to-md.ts`. Reuse
  formatting decisions (highlight/color/callout handling) where the
  semantics match.
- **Images/attachments inside `.one` are binary OLE streams referenced by
  the XML** — map references to streams, sniff extensions, dedupe names;
  same policy as the Graph path.
- **MIME edge cases in `.mht`** (quoted-printable, base64, nested
  multipart, missing boundaries) — hand-rolled parser with tests.
- **Large backup folders** — process files sequentially, stream OLE
  reads, keep memory flat.
- **Scope creep** (.onepkg, .docx, .pdf exports) — out of scope for v1;
  explicit error listing supported formats.

## Dependencies and how to manage them

- **npm `cfb`** for OLE/CFB reading (the one new runtime dependency;
  everything else stays dependency-free — MHTML parser and the XML reader
  hand-rolled unless the spike shows that's reckless, then
  `fast-xml-parser` as a second, still-small dep).
- **Real sample files from the user** (`.mht` + `.one`, ideally one with
  images and attachments) — needed for fixtures and validation; ask the
  user to export them from OneNote.
- Node.js ≥ 22.18 runtime (already required).

## Assumptions and how to validate them

- "Locally saved OneNote files" means `.one` / `.mht` exports or backup
  files — **validate by asking the user which files they actually have**.
- `.mht` HTML is convertible by the existing pipeline — validate by
  converting a real `.mht` and diffing against the Graph export of the
  same page.
- Modern `.one` files keep the OneNote XML in a predictable OLE stream —
  validate in the spike by dumping stream names of a real file.
- Users are fine with a CLI-first rollout (extension command later) —
  validate when the CLI works end-to-end on the user's files.
