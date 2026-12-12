# Local OneNote file formats — spike findings (2026-12-12)

Real samples in `knowledge/temp/local_test_data/` (user's "Knowledge base"
notebook backup): 20 `.one` section files + 2 `.onetoc2` + 1 whole-notebook
`.mht` (11 MB) + 1 `.onepkg` (67 MB cabinet of the same `.one` files).
Findings from inspecting them (read-only, python `olefile` + byte scans).

## `.mht` / `.mhtml` — OneNote "Save As → Web archive" — EASY

- Standard `multipart/related` MIME, boundary `----=_NextPart_…`.
  138 parts in the sample: 1 `text/html` (quoted-printable, UTF-8), 1
  `text/xml` (`knowledgebase_files/filelist.xml`), 135 images
  (`image/png` 114, `image/jpeg` 18, `image/gif` 3).
- Every part has `Content-Location: file:///C:/<hash>/knowledgebase_files/<name>`;
  the HTML references images by the **relative** path
  `knowledgebase_files/imageNNN.png` — so map relative src → Content-Location
  → part body.
- The HTML is the same OneNote-flavored export as the Graph
  `pages/{id}/content` endpoint (`xmlns:o`, div/span layout, Calibri) —
  the existing `src/html-to-md.ts` pipeline applies.
- **Whole notebook/section in ONE html document** (1.36 MB decoded, 180 pages
  in the sample). Pages are NOT marked with ids/comments/hr — a page starts
  at a title `<p>` with `font-family:"Calibri Light";font-size:20.0pt`
  (180 such 20pt divs in the sample = 180 pages). Split pages on that
  title style; page name = title text.
- No `<object data-attachment>` in the sample; regular `<a href>` links
  stay as-is.

## `.one` — OneNote 2013+ section file — HARD (NOT OLE)

- Magic `E4 52 5C 7B 8C D8 A7 4D …` = GUID `{7B5C52E4-D88C-4DA7-AEB1-
  5378D02996D3}` → **[MS-ONESTORE] revision store file**, not an OLE/CFB
  compound file (plan's original assumption disproven: `olefile` rejects it,
  zero `D0CF11E0` OLE headers inside, no plaintext `<Page` / `one:` XML —
  object data is compressed).
- Structure: 1024-byte header → FileNodeListFragment/FileNode graph → object
  spaces + revision manifests; page content = MS-ONE XML inside compressed
  objects. No mature JS/TS parser exists (npm has none; reference
  implementations are Python `onenote2xml` / `one-extract`, Rust
  `onenote.rs`, `libmson`). Hand-rolling MS-ONESTORE + MS-ONE in TS is a
  large, spec-heavy effort.
- The `.onepkg` is a Microsoft Cabinet wrapping the same `.one` files —
  unpacking it (cabextract) still leaves `.one` revision stores.

## `.onetoc2` — notebook table of contents — same revision-store family

- Magic `A1 2F FF 43 D9 EF 76 4C …` = `{43FF2FA1-EFD9-4C76-9EE2-
  10EA5722765F}` — also [MS-ONESTORE]. Small (11 KB); holds section/page
  hierarchy (names, IDs, order). Same parsing problem as `.one`, smaller.

## Implications for the `local-onenote-files` plan

- `.mht` importer is straightforward: multipart parser → split pages on
  20pt title divs → existing html-to-md per page → images from MIME parts
  into `_images/`. Covers the user's whole notebook via the single `.mht`.
- `.one`/`.onetoc2` need an MS-ONESTORE reader — no off-the-shelf TS dep;
  either a dedicated (large) workstream or defer. Folder layout of a backup
  dir (dirs = notebooks, `*.one` = sections) already gives the tree, so
  `.onetoc2` parsing is optional for a `.one` importer.
