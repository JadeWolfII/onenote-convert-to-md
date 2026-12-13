# Local OneNote file formats — spike findings (2026-12-12)

Real samples in `knowledge/temp/local_test_data/` (user's "Knowledge base"
notebook backup): 20 `.one` section files + 2 `.onetoc2` + 1 whole-notebook
`.mht` (11 MB) + 1 `.onepkg` (67 MB cabinet of the same `.one` files).
Findings from inspecting them (read-only, python `olefile` + byte scans).
Spec sources + license rules for [MS-ONESTORE]/[MS-ONE]/[MS-OSHARED]:
`microsoft-open-specs.md` (full spec PDFs stay in gitignored
`knowledge/temp/` — see that file for what may be committed).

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

## Spike 2 (2026-12-12, empirical parse of `SSRS.one`, 5.3 MB)

Container graph confirmed walkable per [MS-ONESTORE] (all offsets verified
against the real file):

- 1024-byte header; `guidFileType` @0 = `{7B5C52E4-…}` (.one).
- Root FileNodeListFragment @ **0x400** (size 0x400): header 16 B
  (magic u64 `0xA4567AB1F5F7F4C4`, FileNodeListID u32, seq u32),
  then FileNodes, then nextFragment (FileChunkReference64x32, 12 B) +
  footer u64 `0x8BC215C38233BA4B` at the end.
- **FileNode header (u32 LE)**: bits 0–9 FileNodeID, bits 10–22 Size,
  bits 23–24 StpFormat, 25–26 CbFormat, 27–30 BaseType (0=inline,
  1=data ref, 2=file-node-list ref), bit 31 reserved=1. Compressed
  stp/cb (formats 2/3) are ×8.
- Root list of SSRS.one: ~30 × FileNodeID **0x008**
  (ObjectSpaceManifestListReferenceFND, base=2, fnd = chunkref + 20-byte
  gosid), one 0x004 (ObjectSpaceManifestRootFND, fnd = 20-byte gosid),
  one 0x090, terminator 0x0FF.
- Object space manifest list (e.g. @0x1168, cb=288): 0x00C
  (RevisionManifestListReferenceFND, gosid) + 0x010 with ref to the
  revision manifest list.
- Revision manifest list (@0x1288): 0x014, 0x01E, **0x0B0** (base=2 ref
  to the object group, e.g. @0x41a0 cb=4032), 0x084, 0x05A×2, 0x01C.
- Object group: 100 × 0x024 (objectID u32 + gosid 20 B mapping), ~90 ×
  **0x0A4** (ObjectSpaceObjectHeaderFNDX, base=1 → chunkref stp/cb to the
  object data + 13 B header), 0x0B4/0x22/0x28/0x8C/0xB8.
- Object data at the refs: **compressed** — no `<one:`/`<?xml` plaintext
  in the file; UTF-16LE strings (page titles) visible inside the
  compressed streams. 4-byte leader `00 00 00 80` (0x80000000) on
  compressed objects; some objects start `01 00 00 00` (likely
  uncompressed PropertySet). Exact LZ token layout still to be pinned down
  in step 1 (known-plaintext crib: UTF-16 page titles).
- `<?xml` DOES appear once at 0x15ccc4 — some object is stored
  uncompressed.

Conclusion: the container/graph layer is fully understood and parseable;
the remaining unknowns for step 1 are the object-data compression token
format and the PropertySet binary layout (MS-OSHARED) / MS-ONE XML inside.

## Spike 3 (2026-12-12, TS reader + compression hunt)

- `src/local/onestore.ts` parses the real `SSRS.one` end-to-end at container
  level: root fragment @0x400 (35 nodes), 30 object-space manifests, latest
  revision per space, object groups; **1,308 object declarations (0x0A4)**
  collected with valid data chunk refs. 4 synthetic-fixture unit tests pass
  (suite now 218).
- nextFragment field order is **stp u64 then cb u32** (fcrNil =
  `FF…FF 00000000`); node fnd chunk refs are stp-then-cb too.
- Compression: object payloads with 4-byte leader `00 00 00 80`
  (0x80000000) are LZ-compressed; UTF-16LE strings (page titles) appear
  verbatim as literal runs (crib: "Dynamic column width" at 0x25ae inside
  the stream starting 0x2588: `00 00 00 80 07 00 f3 1c 00 1c 30 1c …`).
  Brute-forced flag-byte and bit-packed LZSS (LSB/MSB, literal/match
  polarity, LE/BE tokens, 12/4 splits, off ±1, zero-prefilled 4 KB window,
  absolute vs relative offsets) — no decode matched the crib yet.
  → decompression format still open; `decompressObject()` stubbed.

## Spike 4 (2026-12-12, RESOLVED: there is no object-data compression)

- The 4-byte `00 00 00 80` (0x80000000) leader on many object chunks is the
  **ObjectSpaceObjectStreamHeader** (MS-ONESTORE 2.6.5): Count(24 bits)=0,
  bit 30 A=ExtendedStreamsPresent=0, bit 31 B=OsidStreamNotPresent=1 — i.e.
  "0 OIDs, no OSIDs/ContextIDs streams". It is NOT an LZ signature; the LZ77
  hunt in Spike 3 was chasing a misread. MS-ONESTORE/MS-ONE do not document any
  object-data compression at all.
- Object data = plain ObjectSpaceObjectPropSet (2.6.1): OIDs/OSIDs/ContextIDs
  streams then PropertySet (cProperties u16 + rgPrids u32 + rgData; PropertyID
  = id 26 bits | type 5 bits | bool bit 31). UTF-16 strings (page titles) appear
  verbatim because strings are stored uncompressed.
- Full parser implemented (`src/local/one-store.ts`, `one-propset.ts`,
  `one-doc.ts`, `one-md.ts`, `one.ts`; ported from MIT-licensed
  github.com/bonzewu/onenote, © 2026 bonzewu). JCID.IsPropertySet is bit
  0x20000 (not 31). Root-object references: 0x05A body = ExtendedGUID then u32
  role (role-first read order was an early bug).
- Validated on the real backup `knowledge/temp/local_test_data/Knowledge
  base/` (20 `.one`): 181 pages, 126 images, 26 attachments exported;
  `SSRS.one` alone = 41 object spaces, 40 pages.
- Spec sources/license: `microsoft-open-specs.md` (PDFs stay in gitignored
  `knowledge/temp/`; committed docs link learn.microsoft.com).
