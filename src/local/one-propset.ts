// PropertySet decoding for MS-ONESTORE object data (ObjectSpaceObjectPropSet,
// [MS-ONESTORE] 2.6.1) + the MS-ONE property IDs we care about ([MS-ONE] 2.1.12).
//
// Object data layout: OIDs stream (header u32: Count 24 bits, A=ExtendedStreamsPresent
// bit 30, B=OsidStreamNotPresent bit 31; then Count CompactIDs), optional OSIDs
// stream, optional ContextIDs stream, then the PropertySet: cProperties u16,
// rgPrids (u32 each: id 26 bits | type 5 bits | boolValue 1 bit), then rgData.
// Object-reference properties consume CompactIDs from the streams in order.
//
// Ported/adapted from the MIT-licensed github.com/bonzewu/onenote (© 2026 bonzewu).

import { Buffer } from "node:buffer";
import { CompactID, ExtendedGUID, NIL_EXTENDED_GUID, Reader, resolveCompactId } from "./one-store.ts";
import type { GlobalIdTable, ObjectEntry } from "./one-store.ts";
import { OneStoreError } from "./onestore.ts";

export const PropertyType = {
  NO_DATA: 0x1,
  BOOL: 0x2,
  ONE_BYTE: 0x3,
  TWO_BYTES: 0x4,
  FOUR_BYTES: 0x5,
  EIGHT_BYTES: 0x6,
  FOUR_BYTES_LENGTH_DATA: 0x7,
  OBJECT_ID: 0x8,
  ARRAY_OF_OBJECT_IDS: 0x9,
  OBJECT_SPACE_ID: 0xa,
  ARRAY_OF_OBJECT_SPACE_IDS: 0xb,
  CONTEXT_ID: 0xc,
  ARRAY_OF_CONTEXT_IDS: 0xd,
  ARRAY_OF_PROPERTY_VALUES: 0x10,
  PROPERTY_SET: 0x11,
} as const;

/** MS-ONE property IDs with their type bits included (raw rgPrids values). */
export const Prop = {
  PAGE_WIDTH: 0x14001c01,
  PAGE_HEIGHT: 0x14001c02,
  OUTLINE_ELEMENT_CHILD_LEVEL: 0x0c001c03,
  BOLD: 0x08001c04,
  ITALIC: 0x08001c05,
  UNDERLINE: 0x08001c06,
  STRIKETHROUGH: 0x08001c07,
  SUPERSCRIPT: 0x08001c08,
  SUBSCRIPT: 0x08001c09,
  FONT: 0x1c001c0a,
  FONT_SIZE: 0x10001c0b,
  OFFSET_FROM_PARENT_HORIZ: 0x14001c14,
  OFFSET_FROM_PARENT_VERT: 0x14001c15,
  NUMBER_LIST_FORMAT: 0x1c001c1a,
  CONTENT_CHILD_NODES: 0x24001c1f,
  ELEMENT_CHILD_NODES: 0x24001c20,
  RICH_EDIT_TEXT_UNICODE: 0x1c001c22,
  LIST_NODES: 0x24001c26,
  PICTURE_CONTAINER: 0x20001c3f,
  TOPOLOGY_CREATION_TIMESTAMP: 0x18001c65,
  IS_TITLE_TIME: 0x08001c87,
  IS_TITLE_TEXT: 0x08001cb4,
  IS_TITLE_DATE: 0x08001cb5,
  LIST_RESTART: 0x14001cb7,
  CACHED_TITLE_STRING: 0x1c001cf3,
  RICH_EDIT_TEXT_LANG_ID: 0x10001cfe,
  CREATION_TIMESTAMP: 0x14001d09,
  CACHED_TITLE_STRING_FROM_PAGE: 0x1c001d3c,
  ROW_COUNT: 0x14001d57,
  COLUMN_COUNT: 0x14001d58,
  STRUCTURE_ELEMENT_CHILD_NODES: 0x24001d5f,
  AUTHOR: 0x1c001d75,
  LAST_MODIFIED_TIMESTAMP: 0x18001d77,
  LAST_MODIFIED_TIME: 0x14001d7a,
  EMBEDDED_FILE_CONTAINER: 0x20001d9b,
  EMBEDDED_FILE_NAME: 0x1c001d9c,
  IMAGE_FILENAME: 0x1c001dd7,
  PAGE_LEVEL: 0x14001dff,
  TEXT_RUN_INDEX: 0x1c001e12,
  TEXT_RUN_FORMATTING: 0x24001e13,
  HYPERLINK: 0x08001e14,
  HYPERLINK_PROTECTED: 0x08001e19,
  WZ_HYPERLINK_URL: 0x1c001e20,
  IMAGE_ALT_TEXT: 0x1c001e58,
  PARAGRAPH_STYLE: 0x2000342c,
  PARAGRAPH_STYLE_ID: 0x1c00345a,
  NOTE_TAG_SHAPE: 0x10003464,
  NOTE_TAG_LABEL: 0x1c003468,
  NOTE_TAG_COMPLETED: 0x1400346f,
  NOTE_TAG_DEFINITION_OID: 0x20003488,
  NOTE_TAG_STATES: 0x40003489,
  TEXT_EXTENDED_ASCII: 0x1c003498,
  TEXT_RUN_DATA: 0x40003499,
  TEXT_RUN_DATA_OBJECT: 0x24003458,
  WEB_PICTURE_CONTAINER: 0x200034c8,
  CHILD_GRAPH_SPACE_ELEMENT_NODES: 0x2c001d63,
  META_DATA_OBJECTS_ABOVE_GRAPH_SPACE: 0x24003442,
} as const;

export type PropertyValue = boolean | number | Buffer | ExtendedGUID[] | PropertySet | PropertySet[] | null;

export class PropertySet {
  readonly values: ReadonlyMap<number, PropertyValue>;
  constructor(values: ReadonlyMap<number, PropertyValue>) {
    this.values = values;
  }

  get(prop: number): PropertyValue {
    return this.values.get(prop) ?? null;
  }
  has(prop: number): boolean {
    return this.values.has(prop);
  }
  flag(prop: number): boolean {
    const v = this.values.get(prop);
    return typeof v === "boolean" ? v : typeof v === "number" ? v !== 0 : false;
  }
  uint(prop: number): number | null {
    const v = this.values.get(prop);
    return typeof v === "number" && !Number.isNaN(v) ? v : null;
  }
  float32(prop: number): number | null {
    const v = this.uint(prop);
    if (v === null) return null;
    const b = Buffer.alloc(4);
    b.writeUInt32LE(v >>> 0, 0);
    return b.readFloatLE(0);
  }
  raw(prop: number): Buffer | null {
    const v = this.values.get(prop);
    return Buffer.isBuffer(v) ? v : null;
  }
  text(prop: number): string | null {
    const raw = this.raw(prop);
    return raw ? raw.toString("utf16le").replace(/\x00+$/, "") : null;
  }
  ids(prop: number): ExtendedGUID[] {
    const v = this.values.get(prop);
    return Array.isArray(v) && v.every((x) => x instanceof ExtendedGUID) ? (v as ExtendedGUID[]) : [];
  }
  firstId(prop: number): ExtendedGUID | null {
    const found = this.ids(prop);
    return found.length > 0 && !found[0].isNil ? found[0] : null;
  }
  propertySets(prop: number): PropertySet[] {
    const v = this.values.get(prop);
    if (v instanceof PropertySet) return [v];
    if (Array.isArray(v) && v.every((x) => x instanceof PropertySet)) return v as PropertySet[];
    return [];
  }
}

export const EMPTY_PROPERTY_SET = new PropertySet(new Map());

class IdStream {
  private readonly ids: ExtendedGUID[];
  pos = 0;
  constructor(ids: ExtendedGUID[]) {
    this.ids = ids;
  }
  take(count: number): ExtendedGUID[] {
    if (this.pos + count > this.ids.length) {
      throw new OneStoreError(`property set needs ${count} ids, stream has ${this.ids.length - this.pos} left`);
    }
    const chunk = this.ids.slice(this.pos, this.pos + count);
    this.pos += count;
    return chunk;
  }
}

function readIdStream(r: Reader, table: GlobalIdTable): { stream: IdStream; extended: boolean; osidNotPresent: boolean } {
  const raw = r.u32();
  const count = raw & 0xffffff;
  const extended = ((raw >>> 30) & 1) === 1;
  const osidNotPresent = ((raw >>> 31) & 1) === 1;
  const ids: ExtendedGUID[] = [];
  for (let i = 0; i < count; i++) ids.push(resolveCompactId(CompactID.read(r), table));
  return { stream: new IdStream(ids), extended, osidNotPresent };
}

function readPropertySet(r: Reader, oids: IdStream, osids: IdStream, contexts: IdStream): PropertySet {
  const count = r.u16();
  const prids: number[] = [];
  for (let i = 0; i < count; i++) prids.push(r.u32());
  const values = new Map<number, PropertyValue>();

  for (const raw of prids) {
    const type = (raw >>> 26) & 0x1f;
    const key = raw & 0x7fffffff;
    let value: PropertyValue;
    switch (type) {
      case PropertyType.NO_DATA:
        value = null;
        break;
      case PropertyType.BOOL:
        value = ((raw >>> 31) & 1) === 1;
        break;
      case PropertyType.ONE_BYTE:
        value = r.u8();
        break;
      case PropertyType.TWO_BYTES:
        value = r.u16();
        break;
      case PropertyType.FOUR_BYTES:
        value = r.u32();
        break;
      case PropertyType.EIGHT_BYTES:
        value = r.u64();
        break;
      case PropertyType.FOUR_BYTES_LENGTH_DATA:
        value = r.bytes(r.u32());
        break;
      case PropertyType.OBJECT_ID:
        value = oids.take(1);
        break;
      case PropertyType.ARRAY_OF_OBJECT_IDS:
        value = oids.take(r.u32());
        break;
      case PropertyType.OBJECT_SPACE_ID:
        value = osids.take(1);
        break;
      case PropertyType.ARRAY_OF_OBJECT_SPACE_IDS:
        value = osids.take(r.u32());
        break;
      case PropertyType.CONTEXT_ID:
        value = contexts.take(1);
        break;
      case PropertyType.ARRAY_OF_CONTEXT_IDS:
        value = contexts.take(r.u32());
        break;
      case PropertyType.ARRAY_OF_PROPERTY_VALUES: {
        const elementCount = r.u32();
        if (elementCount > 0) r.skip(4); // element PropertyID (must be PROPERTY_SET type)
        value = Array.from({ length: elementCount }, () => readPropertySet(r, oids, osids, contexts));
        break;
      }
      case PropertyType.PROPERTY_SET:
        value = readPropertySet(r, oids, osids, contexts);
        break;
      default:
        throw new OneStoreError(`unknown property type 0x${type.toString(16)} (PropertyID 0x${raw.toString(16)})`);
    }
    values.set(key, value);
  }
  return new PropertySet(values);
}

/** Decodes the ObjectSpaceObjectPropSet chunk of a property-set object. */
export function decodePropertySet(data: Buffer, entry: ObjectEntry): PropertySet {
  if (!entry.ref) return EMPTY_PROPERTY_SET;
  const r = new Reader(data).sub(entry.ref.stp, entry.ref.cb);
  const oids = readIdStream(r, entry.idTable);
  let osids = new IdStream([]);
  let contexts = new IdStream([]);
  let extended = oids.extended;
  if (!oids.osidNotPresent) {
    const s = readIdStream(r, entry.idTable);
    osids = s.stream;
    extended = s.extended;
  }
  if (extended) contexts = readIdStream(r, entry.idTable).stream;
  return readPropertySet(r, oids.stream, osids, contexts);
}
