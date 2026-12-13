// MS-ONE semantic layer: turns a parsed revision store's object graph into the
// plain `Section` model (see one-model.ts).
//
// Object relationships ([MS-ONE] 2.2):
//   section object space
//     jcidSectionNode ── ElementChildNodes ──▶ jcidPageSeriesNode
//     jcidPageSeriesNode ── ChildGraphSpaceElementNodes ──▶ per-page object space ids
//                        ── MetaDataObjectsAboveGraphSpace ──▶ jcidPageMetaData (title, level)
//   page object space
//     jcidPageManifestNode ── ContentChildNodes ──▶ jcidPageNode
//     jcidPageNode ── Structure/ElementChildNodes ──▶ title, outlines, images, attachments
//     jcidOutlineNode ── ElementChildNodes ──▶ jcidOutlineElementNode
//     jcidOutlineElementNode ── ContentChildNodes ──▶ text/image/table/attachment
//                           ── ElementChildNodes ──▶ nested paragraphs (indent)
//                           ── ListNodes ──▶ jcidNumberListNode (list bullet)
//
// Ported/adapted from the MIT-licensed github.com/bonzewu/onenote (© 2026 bonzewu).

import { Buffer } from "node:buffer";
import {
  ROLE_DEFAULT_CONTENT,
  ROLE_METADATA,
  ExtendedGUID,
  readFileData,
  spaceRoot,
} from "./one-store.ts";
import type { ObjectEntry, ObjectSpace, OneStoreFile } from "./one-store.ts";
import { OneStoreError } from "./onestore.ts";
import { EMPTY_PROPERTY_SET, Prop, PropertySet, decodePropertySet } from "./one-propset.ts";
import type {
  Attachment,
  Unsupported,
  Block,
  Image,
  ListMarker,
  NoteTag,
  Outline,
  OutlineItem,
  Page,
  PageElement,
  Paragraph,
  Section,
  Table,
  TableCell,
  TextRun,
} from "./one-model.ts";
import { sameRunFormat } from "./one-model.ts";

export const JCID = {
  SECTION: 0x00060007,
  PAGE_SERIES: 0x00060008,
  PAGE: 0x0006000b,
  OUTLINE: 0x0006000c,
  OUTLINE_ELEMENT: 0x0006000d,
  RICH_TEXT: 0x0006000e,
  IMAGE: 0x00060011,
  NUMBER_LIST: 0x00060012,
  OUTLINE_GROUP: 0x00060019,
  TABLE: 0x00060022,
  TABLE_ROW: 0x00060023,
  TABLE_CELL: 0x00060024,
  TITLE: 0x0006002c,
  PAGE_METADATA: 0x00020030,
  EMBEDDED_FILE: 0x00060035,
  PAGE_MANIFEST: 0x00060037,
} as const;

/** Object types we know but don't convert → hint label in the output (null = silent). */
const UNSUPPORTED_KINDS: Record<number, string | null> = {
  0x00060014: "ink strokes",
  0x00060047: "ink strokes",
  0x0006003c: null, // version-history content, not part of the page body
  0x0006003d: null,
};

/** NoteTagShape values that mean a to-do checkbox ([MS-ONE] 2.3.38). */
const CHECKBOX_SHAPES = new Set([3, 8, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25]);

const INVISIBLE_CHARS = new Set([..."\u200b\u200c\u200d\u2060\ufeff", ...Array.from({ length: 0xf900 - 0xe000 }, (_, i) => String.fromCharCode(0xe000 + i))]);
const HYPERLINK_FIELD = /\ufddfHYPERLINK\s+"([^"]*)"/g;
const MAX_DEPTH = 64;

const EPOCH_1601 = Date.UTC(1601, 0, 1);
const EPOCH_1980 = Date.UTC(1980, 0, 1);

export function filetimeToDate(value: number | null): Date | null {
  if (!value) return null;
  const ms = EPOCH_1601 + value / 10000;
  return Number.isFinite(ms) ? new Date(ms) : null;
}

export function time32ToDate(value: number | null): Date | null {
  if (!value) return null;
  return new Date(EPOCH_1980 + value * 1000);
}

export function cleanText(text: string): string {
  return text
    .replace(/\x00/g, "")
    .replace(/\ufffc/g, "")
    .replace(/\ufddf/g, "")
    .split("")
    .map((c) => (INVISIBLE_CHARS.has(c) ? "" : c))
    .join("")
    .replace("\x0b", "\n")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
}

// ---------------------------------------------------------------------------
// Text runs
// ---------------------------------------------------------------------------

function decodeRunBoundaries(raw: Buffer | null): number[] {
  if (!raw || raw.length < 4) return [];
  const out: number[] = [];
  for (let i = 0; i + 4 <= raw.length; i += 4) out.push(raw.readUInt32LE(i));
  return out;
}

/** Splits text into (start, end) spans per run-boundary; the last run runs to the end. */
export function splitRuns(text: string, boundaries: number[]): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  let start = 0;
  for (const endRaw of boundaries) {
    const end = Math.max(start, Math.min(endRaw, text.length));
    spans.push([start, end]);
    start = end;
  }
  spans.push([start, text.length]);
  return spans;
}

function linkRanges(
  text: string,
  spans: Array<[number, number]>,
  styles: PropertySet[],
): { fieldSpans: Array<[number, number]>; links: Array<[number, number, string]> } {
  const fields: Array<[number, number, string]> = [];
  for (const m of text.matchAll(HYPERLINK_FIELD)) fields.push([m.index, m.index + m[0].length, m[1]]);
  const fieldSpans = fields.map(([s, e]) => [s, e] as [number, number]);
  const links: Array<[number, number, string]> = [];
  const isHyperlink = (i: number) => i < styles.length && styles[i].flag(Prop.HYPERLINK);

  for (let p = 0; p < fields.length; p++) {
    const [, fieldEnd, url] = fields[p];
    const limit = p + 1 < fields.length ? fields[p + 1][0] : text.length;
    let index = -1;
    for (let i = 0; i < spans.length; i++) if (spans[i][0] <= fieldEnd) index = i;
    if (index < 0 || fieldEnd >= spans[index][1]) continue;
    let linkEnd = spans[index][1];
    index += 1;
    while (index < spans.length && isHyperlink(index) && spans[index][0] < limit) {
      linkEnd = spans[index][1];
      index += 1;
    }
    links.push([fieldEnd, Math.min(linkEnd, limit), url]);
  }
  return { fieldSpans, links };
}

function styleFlags(style: PropertySet): Omit<TextRun, "text" | "hyperlink"> {
  return {
    bold: style.flag(Prop.BOLD),
    italic: style.flag(Prop.ITALIC),
    underline: style.flag(Prop.UNDERLINE),
    strikethrough: style.flag(Prop.STRIKETHROUGH),
    superscript: style.flag(Prop.SUPERSCRIPT),
    subscript: style.flag(Prop.SUBSCRIPT),
  };
}

/** Combines text + run boundaries + per-run styles into styled runs; converts HYPERLINK field codes. */
export function buildRuns(text: string, spans: Array<[number, number]>, styles: PropertySet[]): TextRun[] {
  const { fieldSpans, links } = linkRanges(text, spans, styles);
  const cuts = new Set<number>([0, text.length]);
  for (const [s, e] of spans) {
    cuts.add(s);
    cuts.add(e);
  }
  for (const [s, e] of fieldSpans) {
    cuts.add(s);
    cuts.add(e);
  }
  for (const [s, e] of links) {
    cuts.add(s);
    cuts.add(e);
  }
  const sorted = [...cuts].sort((a, b) => a - b);

  const containing = (starts: number[], pos: number) => {
    let idx = -1;
    for (let i = 0; i < starts.length; i++) if (starts[i] <= pos) idx = i;
      else break;
    return idx;
  };
  const spanStarts = spans.map(([s]) => s);
  const fieldStarts = fieldSpans.map(([s]) => s);
  const linkStarts = links.map(([s]) => s);

  const runs: TextRun[] = [];
  for (let i = 0; i + 1 < sorted.length; i++) {
    const [start, end] = [sorted[i], sorted[i + 1]];
    const field = containing(fieldStarts, start);
    if (field >= 0 && end <= fieldSpans[field][1]) continue; // inside a field code — hidden
    const spanIdx = Math.max(containing(spanStarts, start), 0);
    const style = spanIdx < styles.length ? styles[spanIdx] : EMPTY_PROPERTY_SET;
    const piece = cleanText(text.slice(start, end));
    if (!piece) continue;
    let url = style.text(Prop.WZ_HYPERLINK_URL);
    const link = containing(linkStarts, start);
    if (url === null && link >= 0 && end <= links[link][1]) url = links[link][2];
    runs.push({ text: piece, ...styleFlags(style), hyperlink: url ?? null });
  }
  return runs;
}

export function mergeRuns(runs: TextRun[]): TextRun[] {
  const merged: TextRun[] = [];
  for (const run of runs) {
    const prev = merged[merged.length - 1];
    if (prev && sameRunFormat(prev, run)) {
      merged[merged.length - 1] = { ...prev, text: prev.text + run.text };
    } else {
      merged.push(run);
    }
  }
  return merged;
}

/** NumberListFormat strings with a digit placeholder (U+FFFD etc.) are ordered lists. */
export function listMarkerFromFormat(fmt: string): ListMarker {
  const cleaned = fmt.replace(/\x00/g, "");
  const ordered = cleaned.includes("\ufffd") || [...cleaned].some((c) => c >= "0" && c <= "9");
  return { ordered, format: cleaned };
}

// ---------------------------------------------------------------------------
// Object-space view with cached property sets
// ---------------------------------------------------------------------------

export class SpaceView {
  readonly store: OneStoreFile;
  readonly space: ObjectSpace;
  private readonly cache = new Map<string, PropertySet>();
  constructor(store: OneStoreFile, space: ObjectSpace) {
    this.store = store;
    this.space = space;
  }

  entry(oid: ExtendedGUID | null | undefined): ObjectEntry | null {
    if (!oid) return null;
    return this.space.objects.get(oid.key()) ?? null;
  }

  props(oid: ExtendedGUID | null | undefined): PropertySet {
    const entry = this.entry(oid);
    if (!entry) return EMPTY_PROPERTY_SET;
    let cached = this.cache.get(entry.oid.key());
    if (!cached) {
      try {
        cached = decodePropertySet(this.store.data, entry);
      } catch (e) {
        if (e instanceof OneStoreError) {
          cached = EMPTY_PROPERTY_SET;
        } else {
          throw e;
        }
      }
      this.cache.set(entry.oid.key(), cached);
    }
    return cached;
  }

  jcid(oid: ExtendedGUID | null | undefined): number | null {
    return this.entry(oid)?.jcid ?? null;
  }

  fileData(oid: ExtendedGUID | null | undefined): { data: Buffer | null; extension: string | null } {
    const entry = this.entry(oid);
    if (!entry) return { data: null, extension: null };
    return { data: readFileData(this.store, entry.fileDataReference), extension: entry.extension };
  }

  children(oid: ExtendedGUID, prop: number): ExtendedGUID[] {
    return this.props(oid).ids(prop).filter((c) => !c.isNil);
  }
}

// ---------------------------------------------------------------------------
// Page content builder
// ---------------------------------------------------------------------------

class PageBuilder {
  readonly view: SpaceView;
  private readonly visiting = new Set<string>();
  readonly warnings: string[] = [];

  constructor(view: SpaceView) {
    this.view = view;
  }

  private guarded<T>(oid: ExtendedGUID, depth: number, build: () => T): T | null {
    if (this.visiting.has(oid.key()) || depth > MAX_DEPTH) {
      this.warnings.push(`skipped circular or too-deep object reference ${oid}`);
      return null;
    }
    this.visiting.add(oid.key());
    try {
      return build();
    } finally {
      this.visiting.delete(oid.key());
    }
  }

  /** Returns (title text from the title node, top-level page elements sorted by position). */
  pageElements(pageOid: ExtendedGUID): { title: string | null; elements: PageElement[] } {
    const view = this.view;
    const candidates: ExtendedGUID[] = [];
    for (const prop of [Prop.STRUCTURE_ELEMENT_CHILD_NODES, Prop.ELEMENT_CHILD_NODES]) {
      for (const child of view.children(pageOid, prop)) {
        if (!candidates.some((c) => c.key() === child.key())) candidates.push(child);
      }
    }

    let title: string | null = null;
    const positioned: Array<{ v: number; h: number; order: number; el: PageElement }> = [];
    candidates.forEach((child, order) => {
      const jcid = view.jcid(child);
      if (jcid === JCID.TITLE) {
        title = title ?? this.titleText(child);
        return;
      }
      const el = this.pageElement(child, jcid);
      if (!el) return;
      const props = view.props(child);
      positioned.push({
        v: props.float32(Prop.OFFSET_FROM_PARENT_VERT) ?? 0,
        h: props.float32(Prop.OFFSET_FROM_PARENT_HORIZ) ?? 0,
        order,
        el,
      });
    });

    positioned.sort((a, b) => a.v - b.v || a.h - b.h || a.order - b.order);
    return { title, elements: positioned.map((p) => p.el) };
  }

  private pageElement(oid: ExtendedGUID, jcid: number | null): PageElement | null {
    switch (jcid) {
      case JCID.OUTLINE:
        return { kind: "outline", items: this.outlineItems(oid, 0) };
      case JCID.IMAGE:
        return this.image(oid);
      case JCID.EMBEDDED_FILE:
        return this.attachment(oid);
      case null:
        return null;
      default:
        return this.unsupported(jcid);
    }
  }

  private unsupported(jcid: number): Unsupported {
    const label = UNSUPPORTED_KINDS[jcid];
    return { kind: "unsupported", label: label ?? `jcid 0x${jcid.toString(16).padStart(8, "0")}` };
  }

  private titleText(titleOid: ExtendedGUID): string | null {
    const texts: string[] = [];
    for (const outline of this.view.children(titleOid, Prop.ELEMENT_CHILD_NODES)) {
      for (const item of this.outlineItems(outline, 0)) {
        for (const block of item.content) {
          if (block.kind === "paragraph") texts.push(block.runs.map((r) => r.text).join("").trim());
        }
      }
    }
    return texts.filter(Boolean).join(" ") || null;
  }

  outlineItems(container: ExtendedGUID, depth: number): OutlineItem[] {
    const items: OutlineItem[] = [];
    for (const child of this.view.children(container, Prop.ELEMENT_CHILD_NODES)) {
      const jcid = this.view.jcid(child);
      if (jcid === JCID.OUTLINE_ELEMENT) {
        const item = this.guarded(child, depth, () => this.outlineItem(child, depth));
        if (item) items.push(item);
      } else if (jcid === JCID.OUTLINE_GROUP) {
        const group = this.guarded(child, depth, () => this.outlineItems(child, depth + 1));
        if (group) items.push(...group);
      }
    }
    return items;
  }

  private outlineItem(oid: ExtendedGUID, depth: number): OutlineItem {
    const view = this.view;
    const props = view.props(oid);
    const content: Block[] = [];
    for (const child of view.children(oid, Prop.CONTENT_CHILD_NODES)) {
      const block = this.block(child, depth);
      if (block) content.push(block);
    }
    const children = this.outlineItems(oid, depth + 1);

    let listMarker: ListMarker | null = null;
    const listOid = props.firstId(Prop.LIST_NODES);
    if (listOid) {
      const fmt = view.props(listOid).text(Prop.NUMBER_LIST_FORMAT) ?? "";
      listMarker = listMarkerFromFormat(fmt);
    }

    const tags: NoteTag[] = props.propertySets(Prop.NOTE_TAG_STATES).map((s) => this.noteTag(s));
    return { content, children, listMarker, tags };
  }

  private noteTag(state: PropertySet): NoteTag {
    const definition = this.view.props(state.firstId(Prop.NOTE_TAG_DEFINITION_OID));
    const shape = definition.uint(Prop.NOTE_TAG_SHAPE);
    return {
      label: definition.text(Prop.NOTE_TAG_LABEL),
      isCheckbox: shape !== null && CHECKBOX_SHAPES.has(shape),
      completed: state.has(Prop.NOTE_TAG_COMPLETED),
    };
  }

  block(oid: ExtendedGUID, depth: number): Block | null {
    switch (this.view.jcid(oid)) {
      case JCID.RICH_TEXT:
        return this.paragraph(oid);
      case JCID.IMAGE:
        return this.image(oid);
      case JCID.EMBEDDED_FILE:
        return this.attachment(oid);
      case JCID.TABLE: {
        const table = this.guarded(oid, depth, () => this.table(oid, depth));
        return table ?? null;
      }
      // (outline elements never appear as content blocks)
      case null:
        return null;
      default:
        return this.unsupported(this.view.jcid(oid)!);
    }
  }

  private paragraph(oid: ExtendedGUID): Paragraph {
    const view = this.view;
    const props = view.props(oid);
    const unicodeRaw = props.raw(Prop.RICH_EDIT_TEXT_UNICODE);
    const text = unicodeRaw
      ? unicodeRaw.toString("utf16le")
      : (props.raw(Prop.TEXT_EXTENDED_ASCII) ?? Buffer.alloc(0)).toString("latin1");

    const boundaries = decodeRunBoundaries(props.raw(Prop.TEXT_RUN_INDEX));
    const styles = props.ids(Prop.TEXT_RUN_FORMATTING).map((s) => view.props(s));
    const runs = mergeRuns(buildRuns(text, splitRuns(text, boundaries), styles));

    const styleId = view.props(props.firstId(Prop.PARAGRAPH_STYLE)).text(Prop.PARAGRAPH_STYLE_ID);
    return { kind: "paragraph", runs, style: styleId ?? null };
  }

  private image(oid: ExtendedGUID): Image {
    const props = this.view.props(oid);
    const { data, extension } = this.view.fileData(props.firstId(Prop.PICTURE_CONTAINER));
    if (data === null) this.warnings.push("image data not in this file, skipped");
    return {
      kind: "image",
      data,
      extension: (extension ?? ".png").replace(/\x00/g, "").trim() || ".png",
      filename: props.text(Prop.IMAGE_FILENAME),
      altText: props.text(Prop.IMAGE_ALT_TEXT),
    };
  }

  private attachment(oid: ExtendedGUID): Attachment {
    const props = this.view.props(oid);
    const { data } = this.view.fileData(props.firstId(Prop.EMBEDDED_FILE_CONTAINER));
    if (data === null) this.warnings.push("attachment data not in this file, skipped");
    return { kind: "attachment", data, filename: props.text(Prop.EMBEDDED_FILE_NAME) ?? "attachment" };
  }

  private table(oid: ExtendedGUID, depth: number): Table {
    const view = this.view;
    const rows: TableCell[][] = [];
    for (const row of view.children(oid, Prop.ELEMENT_CHILD_NODES)) {
      if (view.jcid(row) !== JCID.TABLE_ROW) continue;
      const cells: TableCell[] = [];
      for (const cell of view.children(row, Prop.ELEMENT_CHILD_NODES)) {
        if (view.jcid(cell) === JCID.TABLE_CELL) cells.push({ items: this.outlineItems(cell, depth + 1) });
      }
      rows.push(cells);
    }
    return { kind: "table", rows };
  }
}

// ---------------------------------------------------------------------------
// Section
// ---------------------------------------------------------------------------

function pageFromSpace(store: OneStoreFile, space: ObjectSpace, sectionMetadata: PropertySet): Page {
  const view = new SpaceView(store, space);
  const builder = new PageBuilder(view);

  const manifest = spaceRoot(space, ROLE_DEFAULT_CONTENT);
  let pageOid: ExtendedGUID | null = null;
  if (manifest && manifest.jcid === JCID.PAGE_MANIFEST) {
    pageOid =
      view.children(manifest.oid, Prop.CONTENT_CHILD_NODES).find((c) => view.jcid(c) === JCID.PAGE) ?? null;
  } else if (manifest && manifest.jcid === JCID.PAGE) {
    pageOid = manifest.oid;
  }

  const metadataEntry = spaceRoot(space, ROLE_METADATA);
  const metadata = metadataEntry ? view.props(metadataEntry.oid) : EMPTY_PROPERTY_SET;

  let titleFromNode: string | null = null;
  let elements: PageElement[] = [];
  let pageProps = EMPTY_PROPERTY_SET;
  if (pageOid) {
    pageProps = view.props(pageOid);
    const built = builder.pageElements(pageOid);
    titleFromNode = built.title;
    elements = built.elements;
  } else {
    builder.warnings.push("page content node not found");
  }

  const title =
    metadata.text(Prop.CACHED_TITLE_STRING) ??
    sectionMetadata.text(Prop.CACHED_TITLE_STRING) ??
    titleFromNode ??
    "Untitled page";
  const level = metadata.uint(Prop.PAGE_LEVEL) ?? sectionMetadata.uint(Prop.PAGE_LEVEL) ?? 1;
  const created = filetimeToDate(
    metadata.uint(Prop.TOPOLOGY_CREATION_TIMESTAMP) ?? sectionMetadata.uint(Prop.TOPOLOGY_CREATION_TIMESTAMP),
  );
  const modified = time32ToDate(pageProps.uint(Prop.LAST_MODIFIED_TIME));

  return {
    title: cleanText(title).trim() || "Untitled page",
    level,
    created,
    modified,
    author: pageProps.text(Prop.AUTHOR),
    elements,
    warnings: builder.warnings,
  };
}

/** Turns a whole `.one` section file into a Section model. */
export function buildSection(store: OneStoreFile, name: string): Section {
  if (store.header.guidFileType !== "7b5c52e4-d88c-4da7-aeb1-5378d02996d3") {
    throw new OneStoreError("this is a notebook table-of-contents file (.onetoc2), it has no page content");
  }
  const rootSpace = store.objectSpaces.get(store.rootGosid.key());
  if (!rootSpace) throw new OneStoreError("root object space not found");
  const rootView = new SpaceView(store, rootSpace);
  const section = spaceRoot(rootSpace, ROLE_DEFAULT_CONTENT);
  if (!section) return { name, pages: [] };

  const pages: Page[] = [];
  for (const series of rootView.children(section.oid, Prop.ELEMENT_CHILD_NODES)) {
    if (rootView.jcid(series) !== JCID.PAGE_SERIES) continue;
    const pageSpaces = rootView.props(series).ids(Prop.CHILD_GRAPH_SPACE_ELEMENT_NODES);
    const metadataIds = rootView.props(series).ids(Prop.META_DATA_OBJECTS_ABOVE_GRAPH_SPACE);
    pageSpaces.forEach((gosid, index) => {
      const space = store.objectSpaces.get(gosid.key());
      const sectionMetadata = index < metadataIds.length ? rootView.props(metadataIds[index]) : EMPTY_PROPERTY_SET;
      if (!space) {
        // the section lists the page but its content never made it into this file
        const title = cleanText(sectionMetadata.text(Prop.CACHED_TITLE_STRING) ?? "Untitled page");
        pages.push({
          title: title.trim() || "Untitled page",
          level: sectionMetadata.uint(Prop.PAGE_LEVEL) ?? 1,
          created: filetimeToDate(sectionMetadata.uint(Prop.TOPOLOGY_CREATION_TIMESTAMP)),
          modified: null,
          author: null,
          elements: [],
          warnings: ["page content is not in this file, only the title was kept"],
        });
        return;
      }
      try {
        pages.push(pageFromSpace(store, space, sectionMetadata));
      } catch (e) {
        if (e instanceof OneStoreError) {
          const title = cleanText(sectionMetadata.text(Prop.CACHED_TITLE_STRING) ?? "Untitled page");
          pages.push({
            title,
            level: 1,
            created: null,
            modified: null,
            author: null,
            elements: [],
            warnings: [`page parse failed: ${e.message}`],
          });
        } else {
          throw e;
        }
      }
    });
  }
  return { name, pages };
}
