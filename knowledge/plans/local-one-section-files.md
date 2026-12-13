# Plan: Local `.one` section file support (local-one-section-files)

Status: **DONE** (implemented 2026-12-12; validated on the real 20-section
"Knowledge base" backup: 181 pages, 126 images, 26 attachments; suite
230/230, tsc clean, extension bundle builds).

Key finding that unblocked everything: object data chunks are **NOT
compressed** — the 4-byte `0x80000000` leader is the
ObjectSpaceObjectStreamHeader (Count=0, OsidStreamNotPresent=1) of the
ObjectSpaceObjectPropSet (MS-ONESTORE 2.6.5), not a compression signature.
The earlier LZ hunt (Spike 3) was chasing a misread. See
`../reference/local-onenote-formats.md` "Spike 4".

Implementation: `src/local/one-store.ts` (header, transaction log,
committed-count-aware node lists, revision manifests with dependent chains,
global id tables, object declarations, FileDataStore), `one-propset.ts`
(ObjectSpaceObjectPropSet/PropertySet decode, MS-ONE property ids),
`one-doc.ts` (section → page-series → page object-graph walk → content
model), `one-md.ts` (model → GFM Markdown + assets), `one.ts`
(`convertOneFile`/`collectOneFiles`, same `<out>/<base>/` layout as `.mht`).
Ported/adapted from the MIT-licensed github.com/bonzewu/onenote parser.
Wired into the `local` CLI command and the VS Code "Import local …" pickers.

## Overview

Support OneNote `.one` section files (the automatic-backup folder format and
"Save As → OneNote") in the `local` command — without Graph sign-in. Spike
findings (2026-12-12, `../reference/local-onenote-formats.md`): modern `.one`
and `.onetoc2` are **[MS-ONESTORE] revision-store** files (magic
`E4525C7B-…` / `A12FFF43-…`), NOT OLE/CFB — 1024-byte header, FileNodeList
fragment/FileNode graph, object spaces with revision manifests, compressed
object data. No mature JS/TS parser exists (reference implementations:
Python onenote2xml / one-extract, Rust onenote.rs, libmson).

## Step-by-step

1. **MS-ONESTORE reader** — DONE (`src/local/one-store.ts` + legacy container
   helpers in `src/local/onestore.ts`): header, transaction log, node lists,
   revision manifests, object declarations, FileDataStore. Validated on the
   real samples (20 `.one` files); clear errors for encrypted/FSSHTTPB files.
2. **MS-ONE object graph → Markdown** — DONE (`one-propset.ts`, `one-doc.ts`,
   `one-md.ts`): page content in `.one` is an object graph (not XML) — outline
   elements, text runs with formatting/hyperlinks, lists, checkboxes, tables,
   images/attachments via the FileDataStore → GFM Markdown.
3. **Wire into `local`** — DONE: `collectOneFiles` + `convertOneFile`,
   per-section output `<out>/<sectionBase>/<page>.md` + `_images/`/`_attachments/`.
4. **VS Code extension** — DONE: "Import local file(s)…"/"folder…" pickers
   accept `.mht`/`.mhtml`/`.one`.
5. **Tests + docs** — DONE: `tests/local-one.test.ts` (12 tests, incl. a
   real-sample integration test that skips when the gitignored sample is
   absent); `docs/local_files.md`, READMEs updated.

## Challenges and how to address them

- Spec-heavy binary format — followed [MS-ONESTORE]/[MS-ONE], validated on
  the user's real files, corrupt input raises `OneStoreError` (caught per
  file in the CLI/extension, never a crash).
- The suspected "object compression" turned out to be a misread stream header;
  no decompression needed. Property sets + object-graph walk were the real
  work — ported from the MIT-licensed bonzewu/onenote reference.
- Out of scope (documented as limitations): `.onepkg` cabinets, `.onetoc2`
  parsing (folder layout suffices), encrypted sections, OneDrive FSSHTTPB
  packaging, ink strokes (noted in place as "not exported").

## Dependencies and how to manage them

- No new npm dependency planned (hand-rolled, like the rest of the core);
  revisit only if the spike proves hand-rolling reckless.
- Real samples already available in `knowledge/temp/local_test_data/`.

## Assumptions and how to validate them

- The user's OneNote version writes the revision-store layout the spec
  describes — validate by dumping object-space structure of the samples.
- Users accept CLI-first again (extension picker accepts `.one` in step 4).

[MS-ONESTORE]: https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-onestore/ae670cd2-4b38-4b24-82d1-87cfb2cc3725
[MS-ONE]: https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-one/75a4c755-1d3f-4f4f-ae46-5f9a0b1a5f3e
