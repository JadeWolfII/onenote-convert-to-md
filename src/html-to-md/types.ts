export interface MdOptions {
  /**
   * Maps an image `src` to the Markdown to emit for it (e.g. a rewritten
   * local path). Receives the alt text. Return null to fall back to the
   * original src.
   */
  imageResolver?: (src: string, alt: string) => string | null;
  /**
   * Maps a link `href` to the Markdown to emit for it (e.g. a rewritten
   * local attachment path). Receives the link text. Return null to fall
   * back to the original href.
   */
  linkResolver?: (href: string, text: string) => string | null;
  /**
   * Maps a downloadable attachment (Graph resource URL) to its local
   * Markdown path. When this returns a path, the link is not rendered
   * inline: a cross-link to the `## Attachments` section is emitted in its
   * place, and the attachment is listed at the end of the document.
   */
  attachmentResolver?: (href: string, text: string) => string | null;
  /**
   * Maps a downloadable resource URL (img `src`/`data-fullres-src`,
   * `<object data>`) to its local path for RAW HTML regions (web pastes,
   * which are serialized back to HTML verbatim). Return null to keep the
   * original URL. Normal (non-paste) images go through `imageResolver`.
   */
  resourceUrlResolver?: (url: string) => string | null;
  /**
   * How to render OneNote highlights (span background-color): "mark"
   * (default) emits `==text==`; "color" keeps the highlight color as
   * `<mark style="background-color:…">text</mark>`.
   */
  highlightStyle?: "mark" | "color";
}

export interface Element {
  type: "element";
  name: string;
  attrs: Record<string, string>;
  children: Node[];
}

export interface Text {
  type: "text";
  text: string;
}

export type Node = Element | Text;

export const HEADINGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);

export const BLOCK = new Set([
  "address", "article", "aside", "blockquote", "details", "div", "dl",
  "fieldset", "figcaption", "figure", "footer", "form", "header", "li",
  "main", "nav", "ol", "p", "pre", "section", "table", "ul", "tr",
  "body", "html", "#root",
]);
