// Pragmatic HTML → Markdown converter for OneNote page HTML — public API.
//
// OneNote page HTML is well-formed but full of inline styles and data-*
// attributes. We don't aim for pixel-perfect output: headings, paragraphs,
// bold/italic/underline/strike (tags and CSS), links, images, lists, tables,
// blockquotes and code blocks are converted; everything else keeps its text.
//
// Implementation lives in ./html-to-md/ (types, entities, parser, text,
// style, serialize, lists, tables, render, cleanup, api).

export * from "./html-to-md/types.ts";
export * from "./html-to-md/entities.ts";
export * from "./html-to-md/parser.ts";
export * from "./html-to-md/text.ts";
export * from "./html-to-md/style.ts";
export * from "./html-to-md/serialize.ts";
export * from "./html-to-md/lists.ts";
export * from "./html-to-md/tables.ts";
export * from "./html-to-md/render.ts";
export * from "./html-to-md/cleanup.ts";
export * from "./html-to-md/api.ts";
