// LZX decompression for Microsoft Cabinet (.cab / .onepkg) files.
//
// Ported from libarchive's archive_read_support_format_cab.c, which is
// BSD-2-Clause licensed:
//   Copyright (c) 2003-2007 Tim Kientzle <kientzle@freebsd.org>
//   All rights reserved.
//   https://github.com/libarchive/libarchive
// The on-disk format is specified in [MS-CAB] (Microsoft Open Specifications).
//
// The decoder keeps a sliding window across the CFDATA blocks of one CAB
// folder, exactly like libarchive: decodeCfdata() decompresses a single
// CFDATA block (one independent bit stream, <= 32768 uncompressed bytes) and
// returns its bytes; the window state persists between calls.

const SLOT_BASE = 15;
const SLOT_MAX = 21;
const SLOTS = [30, 32, 34, 36, 38, 42, 50, 66, 98, 162, 290];

const VERBATIM_BLOCK = 1;
const ALIGNED_OFFSET_BLOCK = 2;
const UNCOMPRESSED_BLOCK = 3;

/** Maximum uncompressed bytes in one CFDATA block (MS-CAB). */
export const MAX_UNCOMPRESS_SIZE = 0x8000;
const MAX_FILE_SIZE = 0xffff * MAX_UNCOMPRESS_SIZE;
const MAX_E8_TRANSLATION = 0x8000 * MAX_UNCOMPRESS_SIZE;

// Decoder states (values match the libarchive state machine).
const ST_RD_TRANSLATION = 0;
const ST_RD_BLOCK_TYPE = 2;
const ST_COPY_UNCOMP1 = 8;
const ST_COPY_UNCOMP2 = 9;
const ST_MAIN = 18;
const ST_LENGTH = 19;
const ST_OFFSET = 20;
const ST_REAL_POS = 21;
const ST_COPY = 22;

export class LzxError extends Error {
  constructor(msg: string) {
    super(`LZX: ${msg}`);
    this.name = "LzxError";
  }
}

const CACHE_MASKS: number[] = [
  0x00000000, 0x00000001, 0x00000003, 0x00000007,
  0x0000000f, 0x0000001f, 0x0000003f, 0x0000007f,
  0x000000ff, 0x000001ff, 0x000003ff, 0x00000fff,
  0x00001fff, 0x00003fff, 0x00007fff, 0x0000ffff,
  0x0001ffff, 0x0003ffff, 0x0007ffff, 0x000fffff,
  0x001fffff, 0x003fffff, 0x007fffff, 0x00ffffff,
  0x01ffffff, 0x03ffffff, 0x07ffffff, 0x0fffffff,
  0x1fffffff, 0x3fffffff, 0x7fffffff, 0xffffffff,
];

/**
 * MSB-first bit reader over a byte buffer, equivalent to libarchive's
 * struct lzx_br with a 64-bit cache. The cache is kept as a JS number holding
 * at most 48 valid bits (< 2^53, so all arithmetic stays exact); bits are
 * loaded as 16-bit little-endian words and consumed from the most significant
 * valid bit, which is exactly the LZX bitstream order.
 */
class BitReader {
  cache = 0;
  avail = 0;
  pos = 0;
  readonly input: Uint8Array;
  constructor(input: Uint8Array) {
    this.input = input;
  }

  get remaining(): number {
    return this.input.length - this.pos;
  }

  fillup(): void {
    while (this.avail <= 32 && this.remaining >= 2) {
      this.cache = this.cache * 65536 + (this.input[this.pos] | (this.input[this.pos + 1] << 8));
      this.pos += 2;
      this.avail += 16;
    }
    if (this.avail <= 32 && this.remaining === 1) {
      // trailing odd byte: load it directly (libarchive stashes it and
      // merges it with the next byte in lzx_br_fixup — same bit content)
      this.cache = this.cache * 256 + this.input[this.pos];
      this.pos += 1;
      this.avail += 8;
    }
  }

  has(n: number): boolean {
    return this.avail >= n;
  }

  /** True when at least n bits are available (filling the cache first). */
  readAhead(n: number): boolean {
    if (this.has(n)) return true;
    this.fillup();
    return this.has(n);
  }

  /** Top n valid bits (n <= avail). */
  bits(n: number): number {
    return Math.floor(this.cache / 2 ** (this.avail - n)) & CACHE_MASKS[n];
  }

  /** Like bits(n) but zero-pads when fewer than n bits remain (end of stream). */
  bitsForced(n: number): number {
    return (this.cache * 2 ** (n - this.avail)) & CACHE_MASKS[n];
  }

  consume(n: number): void {
    this.avail -= n;
    this.cache %= 2 ** this.avail; // keep only the still-valid low bits
  }
}

interface Huffman {
  symbolCount: number;
  bitlen: Uint8Array;
  freq: Uint16Array; // indexed by code length 0..16
  tbl: Uint16Array;
  tblBits: number;
  lookupBits: number;
}

function initHuffman(symbolCount: number, tblBits: number): Huffman {
  return {
    symbolCount,
    bitlen: new Uint8Array(symbolCount),
    freq: new Uint16Array(17),
    tbl: new Uint16Array(1 << tblBits),
    tblBits,
    lookupBits: 0,
  };
}

/** Builds the direct lookup table from canonical code lengths (Kraft-checked). */
function makeHuffmanTable(hf: Huffman): void {
  const bitptn = new Array<number>(17).fill(0);
  const weight = new Array<number>(17).fill(0);
  let ptn = 0;
  let maxbits = 0;
  for (let i = 1, w = 1 << 15; i <= 16; i++, w >>= 1) {
    bitptn[i] = ptn;
    weight[i] = w;
    if (hf.freq[i]) {
      ptn += hf.freq[i] * w;
      maxbits = i;
    }
  }
  if (ptn !== 0 && ptn !== 0x10000) throw new LzxError("invalid Huffman code lengths (Kraft)");
  if (maxbits < 16) {
    const ebits = 16 - maxbits;
    for (let i = 1; i <= maxbits; i++) {
      bitptn[i] >>= ebits;
      weight[i] >>= ebits;
    }
  }
  if (maxbits > hf.tblBits) {
    hf.tblBits = 16;
    hf.tbl = new Uint16Array(1 << 16);
  } else {
    hf.tbl.fill(0);
  }
  hf.lookupBits = maxbits;
  for (let i = 0; i < hf.symbolCount; i++) {
    const len = hf.bitlen[i];
    if (len === 0) continue;
    if (len > maxbits) throw new LzxError("code length exceeds table");
    const p = bitptn[len];
    const cnt = weight[len];
    bitptn[len] = p + cnt;
    hf.tbl.fill(i, p, p + cnt);
  }
}

interface PosSlot {
  base: number;
  footerBits: number;
}

function buildPosTbl(wBits: number): PosSlot[] {
  const wSlot = SLOTS[wBits - SLOT_BASE];
  const baseInc: number[] = [];
  for (let f = 0; f < 18; f++) baseInc[f] = 1 << f;
  const posTbl: PosSlot[] = [];
  let base = 0;
  let footer = 0;
  for (let slot = 0; slot < wSlot; slot++) {
    if (footer === 0) base = slot;
    else base += baseInc[footer];
    if (footer < 17) {
      footer = 0;
      for (let n = base; n; n >>= 1) footer++;
      if (footer <= 2) footer = 0;
      else footer -= 2;
    }
    posTbl.push({ base, footerBits: footer });
  }
  return posTbl;
}

/** E8 call-translation reversal (only active when the stream asks for it). */
function applyTranslation(buf: Uint8Array, translationSize: number, offset: number): void {
  if (offset >= MAX_E8_TRANSLATION || buf.length <= 10) return;
  const end = buf.length - 10;
  for (let p = 0; p < end; p++) {
    if (buf[p] !== 0xe8) continue;
    const address = (buf[p + 1] | (buf[p + 2] << 8) | (buf[p + 3] << 16) | (buf[p + 4] << 24)) | 0;
    const position = offset + p;
    if (address >= -position && address < translationSize) {
      const relative = address >= 0 ? address - position : address + translationSize;
      buf[p + 1] = relative & 0xff;
      buf[p + 2] = (relative >>> 8) & 0xff;
      buf[p + 3] = (relative >>> 16) & 0xff;
      buf[p + 4] = (relative >>> 24) & 0xff;
    }
    p += 4;
  }
}

/**
 * LZX decoder for one CAB folder. Create with the folder's window size
 * (w_bits, 15..21), then call decodeCfdata() once per CFDATA block in order.
 */
export class LzxDecoder {
  private readonly wSize: number;
  private readonly wMask: number;
  private readonly window: Uint8Array;
  private wPos = 0;
  private wFilled = 0;
  private r0 = 1;
  private r1 = 1;
  private r2 = 1;

  private translation = 0;
  private translationSize = 0;
  private blockType = 0;
  private blockBytesAvail = 0;
  private lengthHeader = 0;
  private positionSlot = 0;
  private offsetBits = 0;
  private copyLen = 0;
  private copyPos = 0;
  private uncompPad = 0; // padding byte pending after an odd-sized uncompressed block
  private state = ST_RD_TRANSLATION;

  private readonly posTbl: PosSlot[];
  private readonly at: Huffman;
  private readonly pt: Huffman;
  private readonly mt: Huffman;
  private readonly lt: Huffman;
  private br = new BitReader(new Uint8Array(0));
  private out: Uint8Array = new Uint8Array(0);
  private outPos = 0;

  constructor(wBits: number) {
    if (wBits < SLOT_BASE || wBits > SLOT_MAX) {
      throw new LzxError(`unsupported window size 2^${wBits}`);
    }
    const wSlot = SLOTS[wBits - SLOT_BASE];
    this.wSize = 1 << wBits;
    this.wMask = this.wSize - 1;
    this.window = new Uint8Array(this.wSize);
    this.posTbl = buildPosTbl(wBits);
    this.at = initHuffman(8, 8); // aligned offset tree
    this.pt = initHuffman(20, 10); // pre-tree
    this.mt = initHuffman(256 + (wSlot << 3), 16); // main tree
    this.lt = initHuffman(249, 16); // length tree
  }

  /**
   * Decompresses one CFDATA block. `comp` is the block's compressed payload,
   * `uncompSize` its cbUncomp, `blockIndex` the 0-based CFDATA index within
   * the folder (used for the E8 translation offset).
   */
  decodeCfdata(comp: Uint8Array, uncompSize: number, blockIndex: number): Uint8Array {
    if (uncompSize > MAX_UNCOMPRESS_SIZE) throw new LzxError("CFDATA too large");
    this.br = new BitReader(comp); // fresh bit stream per CFDATA (lzx_cleanup_bitstream)
    this.out = new Uint8Array(uncompSize);
    this.outPos = 0;
    while (this.outPos < uncompSize) {
      const outBefore = this.outPos;
      const bitsBefore = this.br.pos * 8 - this.br.avail; // total bits consumed so far
      if (this.state < ST_MAIN) this.readBlocks();
      else this.decodeBlocks();
      // A pass that neither produced output nor consumed input would loop
      // forever (the bit stream is fixed per CFDATA) — treat it as a corrupt
      // stream instead.
      if (this.outPos === outBefore && this.br.pos * 8 - this.br.avail === bitsBefore) {
        throw new LzxError("no progress — truncated or corrupt stream");
      }
    }
    if (this.translation) {
      applyTranslation(this.out, this.translationSize, blockIndex * MAX_UNCOMPRESS_SIZE);
    }
    return this.out;
  }

  /** Reads block headers / Huffman trees until a data block is ready (state ST_MAIN+). */
  private readBlocks(): void {
    // ST_RD_TRANSLATION / ST_RD_TRANSLATION_SIZE — only at the very start of
    // the folder stream; later calls resume at ST_RD_BLOCK_TYPE
    if (this.state === ST_RD_TRANSLATION) {
      if (!this.br.readAhead(1)) throw new LzxError("truncated stream (translation)");
      this.translation = this.br.bits(1);
      this.br.consume(1);
      if (this.translation) {
        if (!this.br.readAhead(32)) throw new LzxError("truncated stream (translation size)");
        let v = this.br.bits(16);
        this.br.consume(16);
        v = v * 65536 + this.br.bits(16);
        this.br.consume(16);
        if (v > MAX_FILE_SIZE) throw new LzxError("translation size too large");
        this.translationSize = v;
      }
      this.state = ST_RD_BLOCK_TYPE;
    }

    for (;;) {
      if (this.outPos >= this.out.length) return; // CFDATA output full — resume with the next CFDATA
      if (this.state === ST_COPY_UNCOMP1) {
        // raw bytes of an uncompressed block; the block may span CFDATA
        // boundaries, so pause when this CFDATA's output buffer is full
        while (this.blockBytesAvail > 0) {
          if (this.outPos >= this.out.length) return;
          if (this.br.remaining <= 0) throw new LzxError("truncated stream (uncompressed data)");
          const l = Math.min(
            this.blockBytesAvail,
            this.br.remaining,
            this.out.length - this.outPos,
            this.wSize - this.wPos,
          );
          const src = this.br.input.subarray(this.br.pos, this.br.pos + l);
          this.out.set(src, this.outPos);
          this.window.set(src, this.wPos);
          this.br.pos += l;
          this.outPos += l;
          this.wPos = (this.wPos + l) & this.wMask;
          if (this.wFilled < this.wSize) this.wFilled = Math.min(this.wFilled + l, this.wSize);
          this.blockBytesAvail -= l;
        }
        this.state = ST_COPY_UNCOMP2;
        continue;
      }
      if (this.state === ST_COPY_UNCOMP2) {
        if (this.uncompPad) {
          if (this.br.remaining <= 0) return; // padding byte arrives with the next CFDATA
          this.br.pos += 1;
          this.uncompPad = 0;
        }
        this.state = ST_RD_BLOCK_TYPE;
        continue;
      }
      if (this.state !== ST_RD_BLOCK_TYPE) throw new LzxError(`bad header state ${this.state}`);

      // ST_RD_BLOCK_TYPE
      if (!this.br.readAhead(3)) throw new LzxError("truncated stream (block type)");
      this.blockType = this.br.bits(3);
      this.br.consume(3);
      if (
        this.blockType !== VERBATIM_BLOCK &&
        this.blockType !== ALIGNED_OFFSET_BLOCK &&
        this.blockType !== UNCOMPRESSED_BLOCK
      ) {
        throw new LzxError(`invalid block type ${this.blockType}`);
      }
      // ST_RD_BLOCK_SIZE (24 bits)
      if (!this.br.readAhead(24)) throw new LzxError("truncated stream (block size)");
      let blockSize = this.br.bits(8);
      this.br.consume(8);
      blockSize = blockSize * 65536 + this.br.bits(16);
      this.br.consume(16);
      if (blockSize === 0) throw new LzxError("zero block size");
      this.blockBytesAvail = blockSize;

      if (this.blockType === UNCOMPRESSED_BLOCK) {
        this.readUncompressedHeader(blockSize);
        continue; // → ST_COPY_UNCOMP1
      }

      if (this.blockType === ALIGNED_OFFSET_BLOCK) {
        // aligned offset tree: 8 symbols x 3 bits
        if (!this.br.readAhead(3 * this.at.symbolCount)) throw new LzxError("truncated stream (aligned tree)");
        this.at.freq.fill(0);
        for (let i = 0; i < this.at.symbolCount; i++) {
          this.at.bitlen[i] = this.br.bits(3);
          this.at.freq[this.at.bitlen[i]]++;
          this.br.consume(3);
        }
        makeHuffmanTable(this.at);
      }

      // pre-tree + main tree (first 256 symbols), pre-tree + main tree (rest), pre-tree + length tree
      this.readPreTree();
      makeHuffmanTable(this.pt);
      this.readBitlen(this.mt, 0, 256);
      this.readPreTree();
      makeHuffmanTable(this.pt);
      this.readBitlen(this.mt, 256, 0); // freq accumulates across both main-tree halves
      makeHuffmanTable(this.mt);
      this.readPreTree();
      makeHuffmanTable(this.pt);
      this.readBitlen(this.lt, 0, 0);
      makeHuffmanTable(this.lt);

      this.state = ST_MAIN;
      return;
    }
  }

  /** Header of an UNCOMPRESSED block: align, R0/R1/R2; raw copy follows in ST_COPY_UNCOMP1. */
  private readUncompressedHeader(blockSize: number): void {
    // ST_RD_ALIGNMENT: skip padding to a 16-bit boundary
    if (this.br.avail & 15) this.br.consume(this.br.avail & 15);
    else {
      if (!this.br.readAhead(16)) throw new LzxError("truncated stream (alignment)");
      this.br.consume(16);
    }
    // ST_RD_R0/R1/R2: 12 raw bytes — drain whole words from the bit cache first
    const rbytes = new Uint8Array(4);
    const readR = (): number => {
      let n = 0;
      // avail is a multiple of 16 here, so draining whole words keeps n even
      while (n < 4 && this.br.has(16)) {
        const u16 = this.br.bits(16);
        this.br.consume(16);
        rbytes[n++] = u16 & 0xff;
        rbytes[n++] = u16 >>> 8;
      }
      while (n < 4) {
        if (this.br.remaining <= 0) throw new LzxError("truncated stream (R offsets)");
        rbytes[n++] = this.br.input[this.br.pos++];
      }
      return rbytes[0] | (rbytes[1] << 8) | (rbytes[2] << 16) | (rbytes[3] << 24);
    };
    this.r0 = readR();
    this.r1 = readR();
    this.r2 = readR();
    if (this.r0 > 0x7fffffff || this.r1 > 0x7fffffff || this.r2 > 0x7fffffff) {
      throw new LzxError("repeated offset too large");
    }
    this.uncompPad = blockSize & 1;
    this.state = ST_COPY_UNCOMP1;
  }

  /** Reads the 20 pre-tree code lengths (4 bits each). */
  private readPreTree(): void {
    this.pt.freq.fill(0);
    for (let i = 0; i < this.pt.symbolCount; i++) {
      if (!this.br.readAhead(4)) throw new LzxError("truncated stream (pre-tree)");
      this.pt.bitlen[i] = this.br.bits(4);
      this.pt.freq[this.pt.bitlen[i]]++;
      this.br.consume(4);
    }
  }

  /**
   * Reads code lengths for tree `d` via the pre-tree, starting at symbol
   * `from` (end=0 → all symbols). freq is only reset when starting at 0,
   * so the main tree's two halves accumulate one frequency table.
   */
  private readBitlen(d: Huffman, from: number, end: number): void {
    if (end === 0) end = d.symbolCount;
    if (from === 0) d.freq.fill(0);
    let i = from;
    while (i < end) {
      if (!this.br.readAhead(this.pt.lookupBits)) throw new LzxError("truncated stream (bit lengths)");
      let c = this.pt.tbl[this.br.bits(this.pt.lookupBits)];
      this.br.consume(this.pt.bitlen[c]);
      switch (c) {
        case 17: { // 4..19 zero lengths
          if (!this.br.readAhead(4)) throw new LzxError("truncated stream (zeros 17)");
          const same = this.br.bits(4) + 4;
          this.br.consume(4);
          if (same > end - i) throw new LzxError("too many zero lengths");
          for (let j = 0; j < same; j++) d.bitlen[i++] = 0;
          break;
        }
        case 18: { // 20..51 zero lengths
          if (!this.br.readAhead(5)) throw new LzxError("truncated stream (zeros 18)");
          const same = this.br.bits(5) + 20;
          this.br.consume(5);
          if (same > end - i) throw new LzxError("too many zero lengths");
          d.bitlen.fill(0, i, i + same);
          i += same;
          break;
        }
        case 19: { // 4..5 repeated lengths
          if (!this.br.readAhead(1 + this.pt.lookupBits)) throw new LzxError("truncated stream (repeat 19)");
          const same = this.br.bits(1) + 4;
          this.br.consume(1);
          if (same > end - i) throw new LzxError("too many repeated lengths");
          const rbits = this.br.bits(this.pt.lookupBits);
          c = this.pt.tbl[rbits];
          this.br.consume(this.pt.bitlen[c]);
          if (c > d.bitlen[i] + 17) throw new LzxError("invalid repeated length");
          const len = (d.bitlen[i] + 17 - c) % 17;
          for (let j = 0; j < same; j++) d.bitlen[i++] = len;
          d.freq[len] += same;
          break;
        }
        default: {
          if (c > d.bitlen[i] + 17) throw new LzxError("invalid length delta");
          c = (d.bitlen[i] + 17 - c) % 17;
          d.freq[c]++;
          d.bitlen[i++] = c;
          break;
        }
      }
    }
  }

  /** Decodes literal/match symbols of the current block into window + output. */
  private decodeBlocks(): void {
    for (;;) {
      switch (this.state) {
        case ST_MAIN: {
          for (;;) {
            if (this.blockBytesAvail === 0) {
              this.state = ST_RD_BLOCK_TYPE;
              return;
            }
            if (this.outPos >= this.out.length) return; // output full (block may continue in next CFDATA)
            let c: number;
            if (!this.br.readAhead(this.mt.lookupBits)) {
              // end of stream: use remaining bits zero-padded
              c = this.mt.tbl[this.br.bitsForced(this.mt.lookupBits)];
              if (!this.br.has(this.mt.bitlen[c])) throw new LzxError("over-read at end of stream");
              this.br.consume(this.mt.bitlen[c]);
            } else {
              c = this.mt.tbl[this.br.bits(this.mt.lookupBits)];
              this.br.consume(this.mt.bitlen[c]);
            }
            if (c <= 255) {
              this.window[this.wPos] = c;
              this.wPos = (this.wPos + 1) & this.wMask;
              if (this.wFilled < this.wSize) this.wFilled++;
              this.out[this.outPos++] = c;
              this.blockBytesAvail--;
            } else {
              c -= 256;
              this.lengthHeader = c & 7;
              this.positionSlot = c >> 3;
              this.state = ST_LENGTH;
              break;
            }
          }
          continue;
        }
        case ST_LENGTH: {
          if (this.lengthHeader === 7) {
            let c: number;
            if (!this.br.readAhead(this.lt.lookupBits)) {
              c = this.lt.tbl[this.br.bitsForced(this.lt.lookupBits)];
              if (!this.br.has(this.lt.bitlen[c])) throw new LzxError("over-read at end of stream");
              this.br.consume(this.lt.bitlen[c]);
            } else {
              c = this.lt.tbl[this.br.bits(this.lt.lookupBits)];
              this.br.consume(this.lt.bitlen[c]);
            }
            this.copyLen = c + 7 + 2;
          } else {
            this.copyLen = this.lengthHeader + 2;
          }
          if (this.copyLen > this.blockBytesAvail) throw new LzxError("match longer than block");
          switch (this.positionSlot) {
            case 0:
              this.copyPos = this.r0;
              this.state = ST_REAL_POS;
              continue;
            case 1:
              this.copyPos = this.r1;
              this.r1 = this.r0;
              this.r0 = this.copyPos;
              this.state = ST_REAL_POS;
              continue;
            case 2:
              this.copyPos = this.r2;
              this.r2 = this.r0;
              this.r0 = this.copyPos;
              this.state = ST_REAL_POS;
              continue;
            default:
              this.offsetBits = this.posTbl[this.positionSlot].footerBits;
              this.state = ST_OFFSET;
              continue;
          }
        }
        case ST_OFFSET: {
          if (this.blockType === ALIGNED_OFFSET_BLOCK && this.offsetBits >= 3) {
            const offbits = this.offsetBits - 3;
            if (!this.br.readAhead(offbits)) throw new LzxError("truncated stream (offset)");
            this.copyPos = this.br.bits(offbits) * 8;
            this.br.consume(offbits);
            let c: number;
            if (!this.br.readAhead(this.at.lookupBits)) {
              c = this.at.tbl[this.br.bitsForced(this.at.lookupBits)];
              if (!this.br.has(this.at.bitlen[c])) throw new LzxError("over-read at end of stream");
              this.br.consume(this.at.bitlen[c]);
            } else {
              c = this.at.tbl[this.br.bits(this.at.lookupBits)];
              this.br.consume(this.at.bitlen[c]);
            }
            this.copyPos += c;
          } else {
            if (!this.br.readAhead(this.offsetBits)) throw new LzxError("truncated stream (offset)");
            this.copyPos = this.br.bits(this.offsetBits);
            this.br.consume(this.offsetBits);
          }
          this.copyPos += this.posTbl[this.positionSlot].base - 2;
          this.r2 = this.r1;
          this.r1 = this.r0;
          this.r0 = this.copyPos;
          this.state = ST_REAL_POS;
          continue;
        }
        case ST_REAL_POS: {
          if (this.copyPos === 0 || this.copyPos > this.wFilled) throw new LzxError("match before window start");
          this.copyPos = (this.wPos - this.copyPos) & this.wMask;
          this.state = ST_COPY;
          continue;
        }
        case ST_COPY: {
          for (;;) {
            let l = this.copyLen;
            if (this.copyPos > this.wPos) {
              if (l > this.wSize - this.copyPos) l = this.wSize - this.copyPos;
            } else {
              if (l > this.wSize - this.wPos) l = this.wSize - this.wPos;
            }
            if (this.outPos + l > this.out.length) l = this.out.length - this.outPos;
            // byte-by-byte copy: correct even when source and dest overlap
            for (let i = 0; i < l; i++) {
              const b = this.window[this.copyPos];
              this.window[this.wPos] = b;
              this.out[this.outPos++] = b;
              this.copyPos = (this.copyPos + 1) & this.wMask;
              this.wPos = (this.wPos + 1) & this.wMask;
            }
            if (this.wFilled < this.wSize) this.wFilled = Math.min(this.wFilled + l, this.wSize);
            this.blockBytesAvail -= l;
            if (this.copyLen <= l) break; // match finished
            this.copyLen -= l;
            if (this.outPos >= this.out.length) return; // output full; resume in ST_COPY next CFDATA
          }
          this.state = ST_MAIN;
          continue;
        }
        default:
          throw new LzxError(`bad decoder state ${this.state}`);
      }
    }
  }
}
