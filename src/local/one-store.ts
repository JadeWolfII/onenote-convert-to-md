// Full MS-ONESTORE revision-store parser for OneNote `.one` / `.onetoc2`:
// header → transaction log → file node lists → object spaces → revisions →
// object declarations, plus the FileDataStore for embedded binaries.
//
// Ported/adapted from the MIT-licensed reference implementation
// github.com/bonzewu/onenote (© 2026 bonzewu), validated against
// [MS-ONESTORE] v20250520 and the real sample files in knowledge/temp/.
//
// Note: object data chunks are NOT compressed — the 4-byte `0x80000000` seen at
// chunk starts is the ObjectSpaceObjectStreamHeader (Count=0,
// OsidStreamNotPresent=1) of the ObjectSpaceObjectPropSet, not a compression
// signature (see knowledge/reference/local-onenote-formats.md, Spike 4).

import { Buffer } from "node:buffer";
import { FILE_TYPE_ONE, FILE_TYPE_ONETOC2, OneStoreError } from "./onestore.ts";

export { OneStoreError };
export type FormatError = OneStoreError;

const GUID_FILE_FORMAT_REVISION_STORE = "109add3f-911b-49f5-a5d0-1791edc8aed8";
const GUID_FILE_FORMAT_PACKAGING = "638de92f-a6d4-4bc1-9a36-b3fc2511a5b7";
const FILE_DATA_STORE_HEADER_GUID = "bde316e7-2665-4511-a4c4-8d4d0b7a9eac";

const FILE_NODE_LIST_HEADER_MAGIC = 0xa4567ab1f5f7f4c4n;
const FILE_NODE_LIST_FOOTER_MAGIC = 0x8bc215c38233ba4bn;
const MAX_FRAGMENTS = 100000;

export const ROLE_DEFAULT_CONTENT = 0x1;
export const ROLE_METADATA = 0x2;

const FNID = {
  OBJECT_SPACE_MANIFEST_ROOT: 0x004,
  OBJECT_SPACE_MANIFEST_LIST_REFERENCE: 0x008,
  REVISION_MANIFEST_LIST_REFERENCE: 0x010,
  REVISION_MANIFEST_START4: 0x01b,
  REVISION_MANIFEST_END: 0x01c,
  REVISION_MANIFEST_START6: 0x01e,
  REVISION_MANIFEST_START7: 0x01f,
  GLOBAL_ID_TABLE_START: 0x021,
  GLOBAL_ID_TABLE_START2: 0x022,
  GLOBAL_ID_TABLE_ENTRY: 0x024,
  GLOBAL_ID_TABLE_ENTRY2: 0x025,
  GLOBAL_ID_TABLE_ENTRY3: 0x026,
  OBJECT_DECLARATION_WITH_REF_COUNT: 0x02d,
  OBJECT_DECLARATION_WITH_REF_COUNT2: 0x02e,
  OBJECT_REVISION_WITH_REF_COUNT: 0x041,
  OBJECT_REVISION_WITH_REF_COUNT2: 0x042,
  ROOT_OBJECT_REFERENCE2: 0x059,
  ROOT_OBJECT_REFERENCE3: 0x05a,
  REVISION_ROLE_DECLARATION: 0x05c,
  REVISION_ROLE_AND_CONTEXT_DECLARATION: 0x05d,
  OBJECT_DECLARATION_FILE_DATA3_REF_COUNT: 0x072,
  OBJECT_DECLARATION_FILE_DATA3_LARGE_REF_COUNT: 0x073,
  OBJECT_DATA_ENCRYPTION_KEY_V2: 0x07c,
  FILE_DATA_STORE_LIST_REFERENCE: 0x090,
  FILE_DATA_STORE_OBJECT_REFERENCE: 0x094,
  OBJECT_DECLARATION2_REF_COUNT: 0x0a4,
  OBJECT_DECLARATION2_LARGE_REF_COUNT: 0x0a5,
  OBJECT_GROUP_LIST_REFERENCE: 0x0b0,
  OBJECT_GROUP_START: 0x0b4,
  OBJECT_GROUP_END: 0x0b8,
  READ_ONLY_OBJECT_DECLARATION2_REF_COUNT: 0x0c4,
  READ_ONLY_OBJECT_DECLARATION2_LARGE_REF_COUNT: 0x0c5,
  CHUNK_TERMINATOR: 0x0ff,
} as const;

// ---------------------------------------------------------------------------
// Small binary reader (little-endian throughout)
// ---------------------------------------------------------------------------

export class Reader {
  readonly data: Buffer;
  pos: number;
  readonly end: number;
  constructor(data: Buffer, pos = 0, end?: number) {
    this.data = data;
    this.pos = pos;
    this.end = end === undefined ? data.length : Math.min(end, data.length);
    if (pos < 0 || pos > this.end) throw new OneStoreError(`read start ${pos} out of range (${this.end})`);
  }
  get remaining(): number {
    return this.end - this.pos;
  }
  sub(stp: number, cb: number): Reader {
    if (stp < 0 || cb < 0 || stp + cb > this.data.length) {
      throw new OneStoreError(`chunk ref stp=${stp} cb=${cb} exceeds file size ${this.data.length}`);
    }
    return new Reader(this.data, stp, stp + cb);
  }
  bytes(count: number): Buffer {
    if (count < 0 || this.pos + count > this.end) {
      throw new OneStoreError(`read ${count} bytes at ${this.pos}, only ${this.remaining} left`);
    }
    const out = this.data.subarray(this.pos, this.pos + count);
    this.pos += count;
    return Buffer.from(out);
  }
  skip(count: number): void {
    this.bytes(count);
  }
  u8(): number {
    return this.bytes(1).readUInt8(0);
  }
  u16(): number {
    return this.bytes(2).readUInt16LE(0);
  }
  u32(): number {
    return this.bytes(4).readUInt32LE(0);
  }
  u64(): number {
    return Number(this.bytes(8).readBigUInt64LE(0));
  }
  uint(size: 1 | 2 | 4 | 8): number {
    return this.bytes(size).readUIntLE(0, size);
  }
  guid(): string {
    const b = this.bytes(16);
    const hex = (o: number, n: number) =>
      [...b.subarray(o, o + n)].reverse().map((x) => x.toString(16).padStart(2, "0")).join("");
    return `${hex(0, 4)}-${hex(4, 2)}-${hex(6, 2)}-${b.subarray(8, 10).toString("hex")}-${b.subarray(10, 16).toString("hex")}`;
  }
  extendedGuid(): ExtendedGUID {
    return new ExtendedGUID(this.guid(), this.u32());
  }
  fcr64x32(): ChunkRef {
    return { stp: this.u64(), cb: this.u32() };
  }
}

export interface ChunkRef {
  stp: number;
  cb: number;
}

export function isNilRef(ref: ChunkRef): boolean {
  return ref.cb === 0 || ref.stp === 0xffffffff || ref.stp === 0xffffffffffff;
}

/** ExtendedGUID (MS-ONESTORE 2.2.1): GUID + 32-bit sequence number. */
export class ExtendedGUID {
  readonly guid: string;
  readonly n: number;
  constructor(guid: string, n: number) {
    this.guid = guid;
    this.n = n;
  }
  get isNil(): boolean {
    return this.guid === "00000000-0000-0000-0000-000000000000" && this.n === 0;
  }
  key(): string {
    return `${this.guid}:${this.n}`;
  }
  toString(): string {
    return `{${this.guid},${this.n}}`;
  }
  static fromKey(key: string): ExtendedGUID {
    const [guid, n] = key.split(":");
    return new ExtendedGUID(guid, Number(n));
  }
}

export const NIL_EXTENDED_GUID = new ExtendedGUID("00000000-0000-0000-0000-000000000000", 0);

/** CompactID (MS-ONESTORE 2.2.2): 8-bit n + 24-bit guid table index. */
export class CompactID {
  readonly n: number;
  readonly guidIndex: number;
  constructor(n: number, guidIndex: number) {
    this.n = n;
    this.guidIndex = guidIndex;
  }
  static read(r: Reader): CompactID {
    const raw = r.u32();
    return new CompactID(raw & 0xff, raw >>> 8);
  }
  get isNil(): boolean {
    return this.n === 0 && this.guidIndex === 0;
  }
}

export type GlobalIdTable = ReadonlyMap<number, string>;

export function resolveCompactId(cid: CompactID, table: GlobalIdTable): ExtendedGUID {
  if (cid.isNil) return NIL_EXTENDED_GUID;
  const guid = table.get(cid.guidIndex);
  if (guid === undefined) throw new OneStoreError(`CompactID guid index ${cid.guidIndex} not in global id table`);
  return new ExtendedGUID(guid, cid.n);
}

// ---------------------------------------------------------------------------
// Header + transaction log
// ---------------------------------------------------------------------------

export interface StoreHeader {
  guidFileType: string;
  guidFile: string;
  guidFileFormat: string;
  transactionsInLog: number;
  fcrTransactionLog: ChunkRef;
  fcrFileNodeListRoot: ChunkRef;
}

export function parseHeader(data: Buffer): StoreHeader {
  if (data.length < 1024) throw new OneStoreError(`file is ${data.length} bytes, too small for the 1024-byte header`);
  const r = new Reader(data);
  const guidFileType = r.guid();
  const guidFile = r.guid();
  r.skip(16); // guidLegacyFileVersion
  const guidFileFormat = r.guid();
  if (guidFileType !== FILE_TYPE_ONE && guidFileType !== FILE_TYPE_ONETOC2) {
    throw new OneStoreError(`not a OneNote file (guidFileType=${guidFileType})`);
  }
  if (guidFileFormat === GUID_FILE_FORMAT_PACKAGING) {
    throw new OneStoreError("OneDrive/Office 365 FSSHTTPB-packaged file — only desktop revision-store files are supported");
  }
  if (guidFileFormat !== GUID_FILE_FORMAT_REVISION_STORE) {
    throw new OneStoreError(`unsupported guidFileFormat=${guidFileFormat}`);
  }
  r.pos = 96;
  const transactionsInLog = r.u32();
  r.pos = 160;
  const fcrTransactionLog = r.fcr64x32();
  const fcrFileNodeListRoot = r.fcr64x32();
  return { guidFileType, guidFile, guidFileFormat, transactionsInLog, fcrTransactionLog, fcrFileNodeListRoot };
}

/**
 * Returns {FileNodeListID: committed node count}. Fragment tails may hold
 * uncommitted nodes; the transaction log says how many are valid (2.3.3).
 */
export function parseTransactionLog(data: Buffer, header: StoreHeader): Map<number, number> {
  const counts = new Map<number, number>();
  let remaining = header.transactionsInLog;
  let fcr = header.fcrTransactionLog;
  const root = new Reader(data);
  const visited = new Set<number>();
  const pending = new Map<number, number>();

  while (remaining > 0 && !isNilRef(fcr)) {
    if (visited.has(fcr.stp)) break;
    visited.add(fcr.stp);
    const fragment = root.sub(fcr.stp, fcr.cb);
    const entryCount = Math.floor((fcr.cb - 12) / 8);
    for (let i = 0; i < entryCount; i++) {
      const srcId = fragment.u32();
      const value = fragment.u32();
      if (srcId === 0x00000001) {
        for (const [k, v] of pending) counts.set(k, v);
        pending.clear();
        remaining -= 1;
        if (remaining === 0) break;
      } else if (srcId !== 0) {
        pending.set(srcId, value);
      }
    }
    fragment.pos = fcr.stp + entryCount * 8;
    fcr = fragment.fcr64x32();
  }
  return counts;
}

// ---------------------------------------------------------------------------
// File node lists
// ---------------------------------------------------------------------------

export interface FileNode {
  fnid: number;
  baseType: number;
  ref: ChunkRef | null;
  /** Node body positioned after the chunk reference (if any). */
  body: Reader;
}

function readNodeChunkReference(r: Reader, stpFormat: number, cbFormat: number): ChunkRef {
  let stp: number;
  switch (stpFormat) {
    case 0:
      stp = r.u64();
      break;
    case 1:
      stp = r.u32();
      break;
    case 2:
      stp = r.u16() * 8;
      break;
    default:
      stp = r.u32() * 8;
  }
  let cb: number;
  switch (cbFormat) {
    case 0:
      cb = r.u32();
      break;
    case 1:
      cb = r.u64();
      break;
    case 2:
      cb = r.u8() * 8;
      break;
    default:
      cb = r.u16() * 8;
  }
  return { stp, cb };
}

export class FileNodeListReader {
  private readonly root: Reader;
  private readonly committed: ReadonlyMap<number, number>;
  constructor(data: Buffer, committed: ReadonlyMap<number, number>) {
    this.root = new Reader(data);
    this.committed = committed;
  }

  read(fcr: ChunkRef): FileNode[] {
    return [...this.iterNodes(fcr)];
  }

  private *iterNodes(fcr: ChunkRef): Generator<FileNode> {
    let listId: number | null = null;
    let expectedSequence = 0;
    let limit: number | null = null;
    let emitted = 0;
    const visited = new Set<number>();

    while (!isNilRef(fcr)) {
      if (visited.has(fcr.stp) || visited.size > MAX_FRAGMENTS) return;
      visited.add(fcr.stp);
      if (fcr.cb < 36) throw new OneStoreError(`file node list fragment too small (cb=${fcr.cb})`);

      const fragment = this.root.sub(fcr.stp, fcr.cb);
      if (fragment.u64() !== Number(FILE_NODE_LIST_HEADER_MAGIC)) {
        throw new OneStoreError(`offset 0x${fcr.stp.toString(16)} is not a file node list fragment`);
      }
      const fragmentListId = fragment.u32();
      const sequence = fragment.u32();
      if (listId === null) {
        listId = fragmentListId;
        limit = this.committed.get(listId) ?? null;
      } else if (fragmentListId !== listId || sequence !== expectedSequence) {
        return;
      }
      expectedSequence = sequence + 1;

      const nodesEnd = fcr.stp + fcr.cb - 20;
      while (fragment.pos + 4 <= nodesEnd) {
        if (limit !== null && emitted >= limit) return;
        const nodeStart = fragment.pos;
        const raw = fragment.u32();
        const fnid = raw & 0x3ff;
        const size = (raw >> 10) & 0x1fff;
        if (raw === 0 || fnid === FNID.CHUNK_TERMINATOR) break;
        if (size < 4 || nodeStart + size > nodesEnd) break;
        const stpFormat = (raw >> 23) & 0x3;
        const cbFormat = (raw >> 25) & 0x3;
        const baseType = (raw >> 27) & 0xf;
        const body = this.root.sub(nodeStart + 4, size - 4);
        const ref = baseType === 1 || baseType === 2 ? readNodeChunkReference(body, stpFormat, cbFormat) : null;
        yield { fnid, baseType, ref, body };
        emitted += 1;
        fragment.pos = nodeStart + size;
      }

      fragment.pos = nodesEnd;
      fcr = fragment.fcr64x32();
      if (fragment.u64() !== Number(FILE_NODE_LIST_FOOTER_MAGIC)) return;
      if (limit !== null && emitted >= limit) return;
    }
  }
}

// ---------------------------------------------------------------------------
// Objects, revisions, object spaces
// ---------------------------------------------------------------------------

export interface ObjectEntry {
  oid: ExtendedGUID;
  jcid: number;
  /** Chunk ref to the ObjectSpaceObjectPropSet; null for file-data objects. */
  ref: ChunkRef | null;
  idTable: GlobalIdTable;
  fileDataReference: string | null;
  extension: string | null;
}

export function isPropertySetJcid(jcid: number): boolean {
  return (jcid & 0x20000) !== 0;
}

interface Revision {
  rid: ExtendedGUID;
  ridDependent: ExtendedGUID;
  role: number;
  context: ExtendedGUID;
  objects: Map<string, ObjectEntry>;
  roots: Map<number, ExtendedGUID>;
  idTable: Map<number, string>;
}

export interface ObjectSpace {
  gosid: ExtendedGUID;
  objects: ReadonlyMap<string, ObjectEntry>;
  roots: ReadonlyMap<number, ExtendedGUID>;
}

export function spaceRoot(space: ObjectSpace, role = ROLE_DEFAULT_CONTENT): ObjectEntry | null {
  const oid = space.roots.get(role);
  return oid ? (space.objects.get(oid.key()) ?? null) : null;
}

class IdTableBuilder {
  private entries = new Map<number, string>();
  private snap: GlobalIdTable | null = null;
  clear(): void {
    this.entries.clear();
    this.snap = null;
  }
  set(index: number, guid: string): void {
    this.entries.set(index, guid);
    this.snap = null;
  }
  snapshot(): GlobalIdTable {
    if (!this.snap) this.snap = new Map(this.entries);
    return this.snap;
  }
}

function readStringInStorageBuffer(r: Reader): string {
  const cch = r.u32();
  return r.bytes(cch * 2).toString("utf16le");
}

function handleIdTableNode(node: FileNode, table: IdTableBuilder, dependencyTable: GlobalIdTable): boolean {
  switch (node.fnid) {
    case FNID.GLOBAL_ID_TABLE_START:
    case FNID.GLOBAL_ID_TABLE_START2:
      table.clear();
      return true;
    case FNID.GLOBAL_ID_TABLE_ENTRY:
      table.set(node.body.u32(), node.body.guid());
      return true;
    case FNID.GLOBAL_ID_TABLE_ENTRY2: {
      const from = node.body.u32();
      const to = node.body.u32();
      const guid = dependencyTable.get(from);
      if (guid !== undefined) table.set(to, guid);
      return true;
    }
    case FNID.GLOBAL_ID_TABLE_ENTRY3: {
      const copyFrom = node.body.u32();
      const count = node.body.u32();
      const copyTo = node.body.u32();
      for (let i = 0; i < count; i++) {
        const guid = dependencyTable.get(copyFrom + i);
        if (guid !== undefined) table.set(copyTo + i, guid);
      }
      return true;
    }
    default:
      return false;
  }
}

function handleDeclarationNode(
  node: FileNode,
  objects: Map<string, ObjectEntry>,
  table: IdTableBuilder,
  revisions: ReadonlyMap<string, Revision>,
): void {
  const snapshot = table.snapshot();
  const body = node.body;
  switch (node.fnid) {
    case FNID.OBJECT_DECLARATION2_REF_COUNT:
    case FNID.OBJECT_DECLARATION2_LARGE_REF_COUNT:
    case FNID.READ_ONLY_OBJECT_DECLARATION2_REF_COUNT:
    case FNID.READ_ONLY_OBJECT_DECLARATION2_LARGE_REF_COUNT: {
      const oid = resolveCompactId(CompactID.read(body), snapshot);
      const jcid = body.u32();
      objects.set(oid.key(), { oid, jcid, ref: node.ref, idTable: snapshot, fileDataReference: null, extension: null });
      break;
    }
    case FNID.OBJECT_DECLARATION_WITH_REF_COUNT:
    case FNID.OBJECT_DECLARATION_WITH_REF_COUNT2: {
      const oid = resolveCompactId(CompactID.read(body), snapshot);
      const bits = Number(body.bytes(6).readBigUInt64LE(0) & 0xffffffffffffn);
      objects.set(oid.key(), { oid, jcid: 0x20000 | (bits & 0x3ff), ref: node.ref, idTable: snapshot, fileDataReference: null, extension: null });
      break;
    }
    case FNID.OBJECT_REVISION_WITH_REF_COUNT:
    case FNID.OBJECT_REVISION_WITH_REF_COUNT2: {
      const oid = resolveCompactId(CompactID.read(body), snapshot);
      const prev = objects.get(oid.key()) ?? findInRevisions(oid, revisions);
      if (prev) {
        objects.set(oid.key(), { ...prev, ref: node.ref, idTable: snapshot });
      }
      break;
    }
    case FNID.OBJECT_DECLARATION_FILE_DATA3_REF_COUNT:
    case FNID.OBJECT_DECLARATION_FILE_DATA3_LARGE_REF_COUNT: {
      const oid = resolveCompactId(CompactID.read(body), snapshot);
      const jcid = body.u32();
      body.skip(node.fnid === FNID.OBJECT_DECLARATION_FILE_DATA3_REF_COUNT ? 1 : 4);
      const fileDataReference = readStringInStorageBuffer(body);
      const extension = readStringInStorageBuffer(body);
      objects.set(oid.key(), { oid, jcid, ref: null, idTable: snapshot, fileDataReference, extension });
      break;
    }
    default:
      break; // ref-count overrides, signature groups, … — irrelevant to content
  }
}

function findInRevisions(oid: ExtendedGUID, revisions: ReadonlyMap<string, Revision>): ObjectEntry | null {
  for (const rev of revisions.values()) {
    const found = rev.objects.get(oid.key());
    if (found) return found;
  }
  return null;
}

class RevisionManifestParser {
  private readonly lists: FileNodeListReader;
  constructor(lists: FileNodeListReader) {
    this.lists = lists;
  }

  parse(gosid: ExtendedGUID, fcr: ChunkRef): ObjectSpace {
    const revisions = new Map<string, Revision>();
    const assignments = new Map<string, ExtendedGUID>();
    const order: ExtendedGUID[] = [];
    let current: Revision | null = null;

    const assignKey = (context: ExtendedGUID, role: number) => `${context.key()}|${role}`;

    for (const node of this.lists.read(fcr)) {
      switch (node.fnid) {
        case FNID.REVISION_MANIFEST_START4: {
          const rid = node.body.extendedGuid();
          const dependent = node.body.extendedGuid();
          node.body.skip(8); // timeCreation
          current = { rid, ridDependent: dependent, role: node.body.u32(), context: NIL_EXTENDED_GUID, objects: new Map(), roots: new Map(), idTable: new Map() };
          break;
        }
        case FNID.REVISION_MANIFEST_START6:
        case FNID.REVISION_MANIFEST_START7: {
          const rid = node.body.extendedGuid();
          const dependent = node.body.extendedGuid();
          const role = node.body.u32();
          node.body.skip(2); // odcsDefault
          const context = node.fnid === FNID.REVISION_MANIFEST_START7 ? node.body.extendedGuid() : NIL_EXTENDED_GUID;
          current = { rid, ridDependent: dependent, role, context, objects: new Map(), roots: new Map(), idTable: new Map() };
          break;
        }
        case FNID.REVISION_MANIFEST_END:
          if (current) {
            revisions.set(current.rid.key(), current);
            order.push(current.rid);
            assignments.set(assignKey(current.context, current.role), current.rid);
            current = null;
          }
          break;
        case FNID.REVISION_ROLE_DECLARATION: {
          const rid = node.body.extendedGuid();
          assignments.set(assignKey(NIL_EXTENDED_GUID, node.body.u32()), rid);
          break;
        }
        case FNID.REVISION_ROLE_AND_CONTEXT_DECLARATION: {
          const rid = node.body.extendedGuid();
          const role = node.body.u32();
          assignments.set(assignKey(node.body.extendedGuid(), role), rid);
          break;
        }
        case FNID.OBJECT_DATA_ENCRYPTION_KEY_V2:
          throw new OneStoreError("this section is password-protected (encrypted) and cannot be exported");
        default:
          if (current) this.handleRevisionNode(node, current, revisions);
      }
    }

    if (order.length === 0) return { gosid, objects: new Map(), roots: new Map() };

    const contentRid = assignments.get(assignKey(NIL_EXTENDED_GUID, ROLE_DEFAULT_CONTENT)) ?? order[order.length - 1];
    const objects = new Map<string, ObjectEntry>();
    const roots = new Map<number, ExtendedGUID>();
    this.flatten(contentRid, revisions, objects, roots);
    // metadata (e.g. cached page titles) may live in another role's revision
    for (const [key, rid] of assignments) {
      const [ctxKey, roleStr] = key.split("|");
      const role = Number(roleStr);
      if (ctxKey === NIL_EXTENDED_GUID.key() && role !== ROLE_DEFAULT_CONTENT && rid.key() !== contentRid.key()) {
        this.flatten(rid, revisions, objects, roots, true);
      }
    }
    return { gosid, objects, roots };
  }

  private flatten(
    rid: ExtendedGUID,
    revisions: ReadonlyMap<string, Revision>,
    objects: Map<string, ObjectEntry>,
    roots: Map<number, ExtendedGUID>,
    onlyMissing = false,
  ): void {
    const chain: Revision[] = [];
    const seen = new Set<string>();
    let cursor: Revision | undefined = revisions.get(rid.key());
    while (cursor && !seen.has(cursor.rid.key())) {
      seen.add(cursor.rid.key());
      chain.push(cursor);
      cursor = cursor.ridDependent.isNil ? undefined : revisions.get(cursor.ridDependent.key());
    }
    for (const rev of chain.reverse()) {
      for (const [k, v] of rev.objects) if (!onlyMissing || !objects.has(k)) objects.set(k, v);
      for (const [k, v] of rev.roots) if (!onlyMissing || !roots.has(k)) roots.set(k, v);
    }
  }

  private handleRevisionNode(node: FileNode, revision: Revision, revisions: ReadonlyMap<string, Revision>): void {
    switch (node.fnid) {
      case FNID.OBJECT_GROUP_LIST_REFERENCE:
        if (node.ref) this.parseObjectGroup(node.ref, revision);
        break;
      case FNID.ROOT_OBJECT_REFERENCE2: {
        const cid = CompactID.read(node.body);
        const table = new Map(revision.idTable);
        revision.roots.set(node.body.u32(), resolveCompactId(cid, table));
        break;
      }
      case FNID.ROOT_OBJECT_REFERENCE3: {
        const oid = node.body.extendedGuid();
        revision.roots.set(node.body.u32(), oid);
        break;
      }
      default: {
        const dependency = revisions.get(revision.ridDependent.key());
        const dependencyTable: GlobalIdTable = dependency ? new Map(dependency.idTable) : new Map();
        const table = new IdTableBuilder();
        table.snapshot(); // seed from current revision table
        for (const [k, v] of revision.idTable) table.set(k, v);
        if (!handleIdTableNode(node, table, dependencyTable)) {
          handleDeclarationNode(node, revision.objects, table, revisions);
          revision.idTable = new Map(table.snapshot());
        }
      }
    }
  }

  private parseObjectGroup(fcr: ChunkRef, revision: Revision): void {
    const table = new IdTableBuilder();
    for (const node of this.lists.read(fcr)) {
      if (node.fnid === FNID.OBJECT_GROUP_START || node.fnid === FNID.OBJECT_GROUP_END) continue;
      if (!handleIdTableNode(node, table, new Map())) {
        handleDeclarationNode(node, revision.objects, table, new Map());
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Whole file
// ---------------------------------------------------------------------------

export interface OneStoreFile {
  data: Buffer;
  header: StoreHeader;
  rootGosid: ExtendedGUID;
  objectSpaces: ReadonlyMap<string, ObjectSpace>;
  fileDataStore: ReadonlyMap<string, ChunkRef>;
}

export function parseOneStoreFile(data: Buffer): OneStoreFile {
  const header = parseHeader(data);
  const committed = parseTransactionLog(data, header);
  const lists = new FileNodeListReader(data, committed);
  const revisionParser = new RevisionManifestParser(lists);

  let rootGosid = NIL_EXTENDED_GUID;
  const objectSpaces = new Map<string, ObjectSpace>();
  const fileDataStore = new Map<string, ChunkRef>();

  for (const node of lists.read(header.fcrFileNodeListRoot)) {
    switch (node.fnid) {
      case FNID.OBJECT_SPACE_MANIFEST_ROOT:
        rootGosid = node.body.extendedGuid();
        break;
      case FNID.OBJECT_SPACE_MANIFEST_LIST_REFERENCE: {
        if (!node.ref) break;
        const gosid = node.body.extendedGuid();
        objectSpaces.set(gosid.key(), parseObjectSpace(lists, revisionParser, gosid, node.ref));
        break;
      }
      case FNID.FILE_DATA_STORE_LIST_REFERENCE: {
        if (!node.ref) break;
        for (const item of lists.read(node.ref)) {
          if (item.fnid === FNID.FILE_DATA_STORE_OBJECT_REFERENCE && item.ref) {
            fileDataStore.set(item.body.guid(), item.ref);
          }
        }
        break;
      }
    }
  }

  return { data, header, rootGosid, objectSpaces, fileDataStore };
}

function parseObjectSpace(
  lists: FileNodeListReader,
  revisionParser: RevisionManifestParser,
  gosid: ExtendedGUID,
  fcr: ChunkRef,
): ObjectSpace {
  let revisionList: ChunkRef | null = null;
  for (const node of lists.read(fcr)) {
    if (node.fnid === FNID.REVISION_MANIFEST_LIST_REFERENCE && node.ref) revisionList = node.ref;
  }
  if (!revisionList) return { gosid, objects: new Map(), roots: new Map() };
  return revisionParser.parse(gosid, revisionList);
}

/**
 * Reads an embedded file's bytes via its FileDataReference string.
 * `<ifndf>{GUID}` → FileDataStoreObject in the file; `<file>name` → onefiles
 * folder next to the notebook (usually absent in backups) → null.
 */
export function readFileData(store: OneStoreFile, reference: string | null): Buffer | null {
  if (!reference || !reference.startsWith("<ifndf>")) return null;
  const guid = reference.slice("<ifndf>".length).replace(/[{}\x00 ]/g, "").toLowerCase();
  const fcr = store.fileDataStore.get(guid);
  if (!fcr) return null;
  const r = new Reader(store.data).sub(fcr.stp, fcr.cb);
  if (r.guid() !== FILE_DATA_STORE_HEADER_GUID) return null;
  const length = r.u64();
  r.skip(12); // unused + reserved
  return r.bytes(length);
}
