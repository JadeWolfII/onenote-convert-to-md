// Content model for a parsed OneNote section (format-agnostic plain data).
//
// Section
//  └─ Page
//      └─ PageElement: Outline | Image | Attachment | Unsupported
//           └─ OutlineItem (paragraph node, nestable, optional list marker)
//                └─ Block: Paragraph | Image | Attachment | Table | Unsupported

export interface TextRun {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikethrough: boolean;
  superscript: boolean;
  subscript: boolean;
  hyperlink: string | null;
}

export function sameRunFormat(a: TextRun, b: TextRun): boolean {
  return (
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.strikethrough === b.strikethrough &&
    a.superscript === b.superscript &&
    a.subscript === b.subscript &&
    a.hyperlink === b.hyperlink
  );
}

export interface Paragraph {
  kind: "paragraph";
  runs: TextRun[];
  /** OneNote built-in paragraph style id: h1–h6, p, code, quote, cite… */
  style: string | null;
}

export interface Image {
  kind: "image";
  data: Buffer | null;
  extension: string;
  filename: string | null;
  altText: string | null;
}

export interface Attachment {
  kind: "attachment";
  data: Buffer | null;
  filename: string;
}

export interface Unsupported {
  kind: "unsupported";
  label: string;
}

export interface ListMarker {
  ordered: boolean;
  format: string;
}

export interface NoteTag {
  label: string | null;
  isCheckbox: boolean;
  completed: boolean;
}

export interface OutlineItem {
  content: Block[];
  children: OutlineItem[];
  listMarker: ListMarker | null;
  tags: NoteTag[];
}

export interface TableCell {
  items: OutlineItem[];
}

export interface Table {
  kind: "table";
  rows: TableCell[][];
}

export type Block = Paragraph | Image | Attachment | Table | Unsupported;

export interface Outline {
  kind: "outline";
  items: OutlineItem[];
}

export type PageElement = Outline | Image | Attachment | Unsupported;

export interface Page {
  title: string;
  level: number;
  created: Date | null;
  modified: Date | null;
  author: string | null;
  elements: PageElement[];
  warnings: string[];
}

export interface Section {
  name: string;
  pages: Page[];
}
