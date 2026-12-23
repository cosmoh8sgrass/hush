/**
 * Minimal ZIP reader and in-place repacker for `.gcode.3mf`.
 *
 * `fflate` can unzip and zip, but re-zipping would recompress every member and drop
 * their original headers. A print file should come back with only the members Hush
 * replaced being different, so untouched members are copied as the exact bytes they
 * occupy in the archive (local header, data, data descriptor) and only the directory
 * offsets are updated. `fflate` is used for the DEFLATE streams themselves.
 */
import { deflateSync, inflateSync } from 'fflate';
import { HushError } from './errors.js';

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const SIG_ZIP64_EOCD = 0x06064b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;
const ZIP64_EXTRA = 0x0001;
const U32_MAX = 0xffffffff;

export interface ZipEntry {
  name: string;
  /** 0 stored, 8 deflate. */
  method: number;
  flags: number;
  crc: number;
  compressedSize: number;
  size: number;
  /** Offset of the local file header. */
  localOffset: number;
  /** Offset of the member's data. */
  dataStart: number;
  /** End of everything this member occupies, data descriptor included. */
  rawEnd: number;
  /** This member's record in the central directory. */
  centralStart: number;
  centralEnd: number;
}

export interface ZipArchive {
  bytes: Uint8Array;
  /** In central-directory order. */
  entries: ZipEntry[];
  centralOffset: number;
  centralSize: number;
  eocdOffset: number;
  /** Offsets of the ZIP64 end-of-directory record and its locator, when the archive has them. */
  zip64: { recordOffset: number; locatorOffset: number } | null;
}

function damaged(how: string): HushError {
  return new HushError('damaged', `This 3MF file is damaged or only partly copied: ${how}. Export it from your slicer again.`);
}

let crcTable: Int32Array | null = null;

/** CRC-32 as used by ZIP (polynomial 0xEDB88320). */
export function crc32(data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Int32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
      crcTable[i] = c;
    }
  }
  const table = crcTable;
  let crc = -1;
  for (let i = 0; i < data.length; i++) crc = (crc >>> 8) ^ (table[(crc ^ (data[i] as number)) & 0xff] as number);
  return (crc ^ -1) >>> 0;
}

export function isZip(bytes: Uint8Array): boolean {
  return bytes.length >= 22 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05) && (bytes[3] === 0x04 || bytes[3] === 0x06);
}

function u64(view: DataView, at: number): number {
  const value = view.getUint32(at, true) + view.getUint32(at + 4, true) * 0x100000000;
  if (!Number.isSafeInteger(value)) throw new Error('This archive is larger than Hush can handle.');
  return value;
}

/** Read the directory of a ZIP archive. Throws on anything that is not a plain, single-disk archive. */
export function readZip(bytes: Uint8Array): ZipArchive {
  const n = bytes.length;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  // The end record is the last 22 bytes plus a comment of at most 65535.
  for (let i = n - 22; i >= 0 && i >= n - 22 - 0xffff; i--) {
    if (view.getUint32(i, true) === SIG_EOCD && i + 22 + view.getUint16(i + 20, true) === n) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw damaged('its end is missing');
  if (view.getUint16(eocd + 4, true) !== 0 || view.getUint16(eocd + 6, true) !== 0) {
    throw new Error('Multi-disk ZIP archives are not supported.');
  }
  let count = view.getUint16(eocd + 10, true);
  let centralSize = view.getUint32(eocd + 12, true);
  let centralOffset = view.getUint32(eocd + 16, true);

  let zip64: ZipArchive['zip64'] = null;
  const locator = eocd - 20;
  if (locator >= 0 && view.getUint32(locator, true) === SIG_ZIP64_LOCATOR) {
    const recordOffset = u64(view, locator + 8);
    if (recordOffset + 56 > n || view.getUint32(recordOffset, true) !== SIG_ZIP64_EOCD) {
      throw damaged('its directory cannot be read');
    }
    count = u64(view, recordOffset + 32);
    centralSize = u64(view, recordOffset + 40);
    centralOffset = u64(view, recordOffset + 48);
    zip64 = { recordOffset, locatorOffset: locator };
  }
  if (centralOffset + centralSize > n) throw damaged('its directory cannot be read');

  const decoder = new TextDecoder('utf-8');
  const entries: ZipEntry[] = [];
  let p = centralOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > n || view.getUint32(p, true) !== SIG_CENTRAL) throw damaged('its directory cannot be read');
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const crc = view.getUint32(p + 16, true);
    let compressedSize = view.getUint32(p + 20, true);
    let size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    let localOffset = view.getUint32(p + 42, true);
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    // ZIP64 extra field: only the values that overflowed, in this fixed order.
    let x = p + 46 + nameLen;
    const extraEnd = x + extraLen;
    while (x + 4 <= extraEnd) {
      const id = view.getUint16(x, true);
      const len = view.getUint16(x + 2, true);
      if (id === ZIP64_EXTRA) {
        let q = x + 4;
        if (size === U32_MAX) {
          size = u64(view, q);
          q += 8;
        }
        if (compressedSize === U32_MAX) {
          compressedSize = u64(view, q);
          q += 8;
        }
        if (localOffset === U32_MAX) localOffset = u64(view, q);
      }
      x += 4 + len;
    }
    if (localOffset + 30 > n || view.getUint32(localOffset, true) !== SIG_LOCAL) {
      throw damaged(`"${name}" cannot be read`);
    }
    const dataStart = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true);
    const centralEnd = extraEnd + commentLen;
    entries.push({ name, method, flags, crc, compressedSize, size, localOffset, dataStart, rawEnd: 0, centralStart: p, centralEnd });
    p = centralEnd;
  }

  const byOffset = entries.slice().sort((a, b) => a.localOffset - b.localOffset);
  for (let i = 0; i < byOffset.length; i++) {
    const entry = byOffset[i] as ZipEntry;
    entry.rawEnd = i + 1 < byOffset.length ? (byOffset[i + 1] as ZipEntry).localOffset : centralOffset;
    if (entry.dataStart + entry.compressedSize > entry.rawEnd) throw damaged(`"${entry.name}" cannot be read`);
  }
  return { bytes, entries, centralOffset, centralSize, eocdOffset: eocd, zip64 };
}

/** The uncompressed content of a member, checked against its CRC. */
export function readEntry(archive: ZipArchive, entry: ZipEntry): Uint8Array {
  if (entry.flags & 1) throw new Error(`Member "${entry.name}" is encrypted.`);
  const packed = archive.bytes.subarray(entry.dataStart, entry.dataStart + entry.compressedSize);
  let data: Uint8Array;
  if (entry.method === 0) data = packed;
  else if (entry.method === 8) data = inflate(packed, entry);
  else throw new Error(`Member "${entry.name}" uses compression method ${entry.method}, which is not supported.`);
  if (data.length !== entry.size || crc32(data) !== entry.crc) {
    throw damaged(`"${entry.name}" does not match its checksum`);
  }
  return data;
}

/** DEFLATE cannot do better than 258 bytes from two bits. */
const MOST_RATIO = 1032;

const MOST_BYTES = 2 ** 31;

function inflate(packed: Uint8Array, entry: ZipEntry): Uint8Array {
  if (entry.size === 0) return new Uint8Array(0);
  // The size is only a claim, and the memory for it is taken before anything is unpacked.
  if (entry.size > packed.length * MOST_RATIO) throw damaged(`"${entry.name}" claims a size it cannot have`);
  if (entry.size > MOST_BYTES) throw new HushError('damaged', `"${entry.name}" is larger than 2 GB, which is more than Hush can handle.`);
  try {
    return inflateSync(packed, { out: new Uint8Array(entry.size) });
  } catch {
    throw damaged(`"${entry.name}" cannot be unpacked`);
  }
}

/** A member's extra field without its ZIP64 block; the rewritten headers carry real sizes. */
function stripZip64(extra: Uint8Array): Uint8Array {
  const view = new DataView(extra.buffer, extra.byteOffset, extra.byteLength);
  const keep: Uint8Array[] = [];
  let total = 0;
  let x = 0;
  while (x + 4 <= extra.length) {
    const len = view.getUint16(x + 2, true);
    if (view.getUint16(x, true) !== ZIP64_EXTRA) {
      const block = extra.subarray(x, x + 4 + len);
      keep.push(block);
      total += block.length;
    }
    x += 4 + len;
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const block of keep) {
    out.set(block, at);
    at += block.length;
  }
  return out;
}

/**
 * The archive with some members' content replaced (keys are member names).
 * Every other member keeps its exact bytes; members keep their order.
 */
export function replaceEntries(archive: ZipArchive, replacements: Map<string, Uint8Array>): Uint8Array {
  const src = archive.bytes;
  const srcView = new DataView(src.buffer, src.byteOffset, src.byteLength);
  for (const name of replacements.keys()) {
    if (!archive.entries.some((e) => e.name === name)) throw new Error(`The archive has no member "${name}".`);
  }

  const chunks: Uint8Array[] = [];
  let length = 0;
  const push = (chunk: Uint8Array): void => {
    chunks.push(chunk);
    length += chunk.length;
  };

  const newOffset = new Map<ZipEntry, number>();
  const rebuilt = new Map<ZipEntry, { crc: number; compressedSize: number; size: number; method: number; flags: number }>();
  const byOffset = archive.entries.slice().sort((a, b) => a.localOffset - b.localOffset);
  for (const entry of byOffset) {
    newOffset.set(entry, length);
    const content = replacements.get(entry.name);
    if (content === undefined) {
      push(src.subarray(entry.localOffset, entry.rawEnd));
      continue;
    }
    const method = entry.method === 0 ? 0 : 8;
    const packed = method === 0 ? content : deflateSync(content, { level: 6 });
    // Sizes go in the header, so the "sizes follow the data" flag (bit 3) is cleared.
    const flags = entry.flags & ~0x0008;
    const nameLen = srcView.getUint16(entry.localOffset + 26, true);
    const header = new Uint8Array(30 + nameLen);
    const hv = new DataView(header.buffer);
    hv.setUint32(0, SIG_LOCAL, true);
    hv.setUint16(4, 20, true);
    hv.setUint16(6, flags, true);
    hv.setUint16(8, method, true);
    // Modification time and date are kept so the same input always gives the same archive.
    hv.setUint16(10, srcView.getUint16(entry.localOffset + 10, true), true);
    hv.setUint16(12, srcView.getUint16(entry.localOffset + 12, true), true);
    const crc = crc32(content);
    hv.setUint32(14, crc, true);
    hv.setUint32(18, packed.length, true);
    hv.setUint32(22, content.length, true);
    hv.setUint16(26, nameLen, true);
    hv.setUint16(28, 0, true);
    header.set(src.subarray(entry.localOffset + 30, entry.localOffset + 30 + nameLen), 30);
    push(header);
    push(packed);
    rebuilt.set(entry, { crc, compressedSize: packed.length, size: content.length, method, flags });
  }

  const centralOffset = length;
  for (const entry of archive.entries) {
    const offset = newOffset.get(entry) as number;
    const fresh = rebuilt.get(entry);
    if (!fresh) {
      const record = src.slice(entry.centralStart, entry.centralEnd);
      const rv = new DataView(record.buffer);
      if (rv.getUint32(42, true) === U32_MAX) throw new Error('This archive is larger than Hush can handle.');
      rv.setUint32(42, offset, true);
      push(record);
      continue;
    }
    const nameLen = srcView.getUint16(entry.centralStart + 28, true);
    const extraLen = srcView.getUint16(entry.centralStart + 30, true);
    const commentLen = srcView.getUint16(entry.centralStart + 32, true);
    const nameAt = entry.centralStart + 46;
    const extra = stripZip64(src.subarray(nameAt + nameLen, nameAt + nameLen + extraLen));
    const record = new Uint8Array(46 + nameLen + extra.length + commentLen);
    record.set(src.subarray(entry.centralStart, entry.centralStart + 46));
    const rv = new DataView(record.buffer);
    rv.setUint16(6, 20, true);
    rv.setUint16(8, fresh.flags, true);
    rv.setUint16(10, fresh.method, true);
    rv.setUint32(16, fresh.crc, true);
    rv.setUint32(20, fresh.compressedSize, true);
    rv.setUint32(24, fresh.size, true);
    rv.setUint16(30, extra.length, true);
    rv.setUint32(42, offset, true);
    record.set(src.subarray(nameAt, nameAt + nameLen), 46);
    record.set(extra, 46 + nameLen);
    record.set(src.subarray(nameAt + nameLen + extraLen, nameAt + nameLen + extraLen + commentLen), 46 + nameLen + extra.length);
    push(record);
  }
  const centralSize = length - centralOffset;
  if (length > U32_MAX) throw new Error('The repacked archive would be larger than Hush can handle.');

  if (archive.zip64) {
    const recordOffset = length;
    const record = src.slice(archive.zip64.recordOffset, archive.zip64.locatorOffset);
    const rv = new DataView(record.buffer);
    rv.setUint32(40, centralSize, true);
    rv.setUint32(44, 0, true);
    rv.setUint32(48, centralOffset, true);
    rv.setUint32(52, 0, true);
    push(record);
    const locator = src.slice(archive.zip64.locatorOffset, archive.eocdOffset);
    const lv = new DataView(locator.buffer);
    lv.setUint32(8, recordOffset, true);
    lv.setUint32(12, 0, true);
    push(locator);
  }
  const end = src.slice(archive.eocdOffset);
  const ev = new DataView(end.buffer);
  // 0xFFFFFFFF means "see the ZIP64 record"; such a field has to stay that way.
  if (ev.getUint32(12, true) !== U32_MAX) ev.setUint32(12, centralSize, true);
  if (ev.getUint32(16, true) !== U32_MAX) ev.setUint32(16, centralOffset, true);
  push(end);

  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}
