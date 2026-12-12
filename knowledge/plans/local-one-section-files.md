# Plan: Local `.one` section file support (local-one-section-files)

Status: DRAFT — proposed 2026-12-12 (deferred out of `local-onenote-files`,
which shipped `.mht` support + the VS Code "Import local file…" command).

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

1. **MS-ONESTORE reader** (`src/local/onestore.ts`): parse the header, walk
   the FileNode graph to the object spaces + revision manifests, take the
   latest revision per object, decompress object data per the spec. Validate
   against the real samples in `knowledge/temp/local_test_data/` (20 `.one`
   files + 2 `.onetoc2`); fail with a clear "unsupported/corrupt .one" error.
2. **MS-ONE XML → Markdown mapper** (`src/local/one-xml-to-md.ts`): map
   `Page`/`Outline`/`OE`/`T` runs (CDATA text), `List`, `Table`, QuickStyle
   formatting, image/attachment object references to Markdown; export the
   referenced binary objects into `_images/`/`_attachments/` (extension
   sniffed via `src/filetype.ts`). Reuse formatting semantics from
   `html-to-md.ts` where they match.
3. **Wire into `local`**: `collectMhtFiles` → a generic collector accepting
   `.one` (and `.onetoc2` for the notebook tree/section order when importing
   a whole backup folder); per-section output `<out>/<section>/<page>.md`.
4. **VS Code extension**: the "Import local file…" picker also accepts
   `.one` files/folders.
5. **Tests + docs**: fixtures from scrubbed real samples; `docs/local_files.md`
   updated.

## Challenges and how to address them

- Spec-heavy binary format with version-dependent layout — follow
  [MS-ONESTORE]/[MS-ONE] strictly, validate on the user's real files, never
  crash on corrupt input.
- Object compression and property sets are the hard part — budget most of the
  effort here; consider porting the relevant parts of onenote.rs/onenote2xml.
- Scope: `.onepkg` (Cabinet wrapper) and `.onetoc2` parsing only if cheap
  after the reader exists.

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
