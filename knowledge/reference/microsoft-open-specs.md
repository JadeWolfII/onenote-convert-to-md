# Microsoft Open Specifications used by this project — sources & license

Specs behind the local `.one` / `.onetoc2` import (plan
`../plans/local-one-section-files.md`):

| Spec | Covers | Official page |
|---|---|---|
| [MS-ONESTORE] | `.one` / `.onetoc2` revision-store container (FileNode graph, object data compression) | https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-onestore/ae670cd2-4b38-4b24-82d1-87cfb2cc3725 |
| [MS-ONE] | OneNote XML schema inside the objects (`<one:Page>` …) | https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-one/73d22548-a613-4350-8c23-07d15576be50 |
| [MS-OSHARED] 2.3.3.2 | PropertySet binary layout (object properties) | https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-oshared/8419d374-b2ec-49fb-b736-50dd19108910 |
| [MS-WUSP] / [MS-DRSR] 2.2 | LZ77 compression algorithm used for compressed object data | https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-wusp/fb98aa28-5cd7-407f-8869-a6cef1ff1ccb |

## License — what we may do with these documents

These are **Microsoft copyrighted** documents, *not* MPL (an MPL 2.0 text is
irrelevant to them). Page 1 of each PDF carries the "Intellectual Property
Rights Notice for Open Specifications Documentation", which grants:

- **Copies for development**: "you can make copies of it in order to develop
  implementations of the technologies described" — regardless of website
  terms of use.
- **Portions in our own work**: you may "distribute portions of it in your
  implementations … or in your documentation as necessary to properly document
  the implementation", plus any schemas/IDLs/code samples included.
- **Patents**: MS-ONESTORE / MS-ONE / MS-OSHARED are covered by the
  Microsoft Open Specifications Promise — implementing them is patent-safe.
- Everything else is reserved ("Reservation of Rights"); no trademark rights.

### Project rule (repo is public on GitHub)

- Full PDF downloads live **only in `knowledge/temp/`** (gitignored) — that is
  the "make copies to develop implementations" case. Never commit the full
  PDFs to this repository; the notice grants portions, not unrestricted
  redistribution of the whole document.
- Committed docs (`docs/`, `knowledge/reference/`, READMEs) **link the official
  learn.microsoft.com pages** and may quote **short excerpts** with attribution
  ("© Microsoft Corporation") where needed to document our implementation.
- Local text extracts for grepping (e.g. `pdftotext` output) also stay in
  `knowledge/temp/`.
