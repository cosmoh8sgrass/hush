/**
 * Print-file containers: a bare `.gcode`, or a `.gcode.3mf` (a ZIP whose
 * `Metadata/plate_N.gcode` members are the sliced plates).
 *
 * Format notes are from Snapmaker's 3mfwiki `gcode_3mf_standard.md`: each plate has a
 * `Metadata/plate_N.gcode.md5` member holding the MD5 of the uncompressed G-code as
 * 32 upper-case hex characters with no newline, and plate numbers can be sparse.
 */
import { HushError } from './errors.js';
import { md5Hex } from './md5.js';
import type { Plate, PrintFile, SaveOptions } from './types.js';
import { isZip, readEntry, readZip, replaceEntries } from './zip.js';

const PLATE_MEMBER = /^Metadata\/plate_(\d+)\.gcode$/;
const SLICE_INFO = 'Metadata/slice_info.config';

function ascii(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}

/** Open a `.gcode` or `.gcode.3mf` and list its plates. */
export function openPrintFile(bytes: Uint8Array, fileName: string): PrintFile {
  if (!isZip(bytes)) return { kind: 'gcode', fileName, plates: [{ name: fileName, gcode: bytes }] };
  const archive = readZip(bytes);
  const found: Array<{ number: number; plate: Plate }> = [];
  for (const entry of archive.entries) {
    const m = PLATE_MEMBER.exec(entry.name);
    if (!m) continue;
    found.push({ number: Number(m[1]), plate: { name: entry.name.slice('Metadata/'.length), gcode: readEntry(archive, entry) } });
  }
  if (found.length === 0) {
    throw new HushError('not-sliced', `${fileName} is a 3MF project without sliced G-code. Slice it and export it as a .gcode.3mf first.`);
  }
  found.sort((a, b) => a.number - b.number);
  return { kind: 'gcode3mf', fileName, plates: found.map((f) => f.plate) };
}

/**
 * Set the `prediction` (print time in seconds) of the given plates in `slice_info.config`.
 * Only the digits inside `<metadata key="prediction" value="…"/>` of a `<plate>` whose
 * `index` matches are replaced; every other byte of the member is kept.
 */
export function updateSliceInfo(config: Uint8Array, secondsByPlate: Map<number, number>): Uint8Array {
  const text = new TextDecoder('utf-8').decode(config);
  // TextDecoder drops a byte-order mark and replaces invalid bytes; if either happened
  // the text cannot be written back faithfully, so the member is left alone.
  if (!sameBytes(new TextEncoder().encode(text), config)) return config;
  let changed = false;
  // Cut at the end tags: a pattern from one tag to the other takes minutes when a broken file has many without an end.
  const parts = text.split('</plate>');
  const last = parts.length - 1;
  const starts = parts.map((part, i) => (i === last ? -1 : part.indexOf('<plate>')));
  const only = starts.filter((at) => at >= 0).length === 1 && secondsByPlate.size === 1 ? [...secondsByPlate.values()][0] : undefined;
  const withTime = (block: string): string => {
    const index = /<metadata\s+key="index"\s+value="(\d+)"\s*\/>/.exec(block);
    const seconds = index ? secondsByPlate.get(Number(index[1])) : only;
    if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return block;
    return block.replace(/(<metadata\s+key="prediction"\s+value=")(\d+)(")/, (_all, head: string, old: string, tail: string) => {
      const value = String(Math.round(seconds));
      if (value !== old) changed = true;
      return head + value + tail;
    });
  };
  const out = parts.map((part, i) => ((starts[i] as number) < 0 ? part : part.slice(0, starts[i]) + withTime(part.slice(starts[i])))).join('</plate>');
  return changed ? new TextEncoder().encode(out) : config;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Write the file back with some plates replaced (`replaced` is keyed by plate name).
 *
 * For a `.gcode.3mf` this replaces each plate's G-code member and rewrites its `.md5`
 * member (32 upper-case hex characters, no newline), which is what the firmware checks.
 * With `options.predictedSeconds`, that plate's `prediction` in
 * `Metadata/slice_info.config` is updated too. Every other member keeps its exact bytes.
 */
export function savePrintFile(original: Uint8Array, file: PrintFile, replaced: Map<string, Uint8Array>, options: SaveOptions = {}): Uint8Array {
  for (const name of replaced.keys()) {
    if (!file.plates.some((p) => p.name === name)) throw new Error(`${file.fileName} has no plate named "${name}".`);
  }
  if (file.kind === 'gcode') {
    const plate = file.plates[0];
    return (plate && replaced.get(plate.name)) ?? original;
  }
  if (replaced.size === 0) return original;

  const archive = readZip(original);
  const members = new Map<string, Uint8Array>();
  const seconds = new Map<number, number>();
  for (const [name, gcode] of replaced) {
    const member = `Metadata/${name}`;
    members.set(member, gcode);
    if (archive.entries.some((e) => e.name === `${member}.md5`)) members.set(`${member}.md5`, ascii(md5Hex(gcode, true)));
    const predicted = options.predictedSeconds?.get(name);
    const m = PLATE_MEMBER.exec(member);
    if (predicted !== undefined && m) seconds.set(Number(m[1]), predicted);
  }
  const info = archive.entries.find((e) => e.name === SLICE_INFO);
  if (info && seconds.size > 0) {
    const before = readEntry(archive, info);
    const after = updateSliceInfo(before, seconds);
    if (after !== before) members.set(SLICE_INFO, after);
  }
  return replaceEntries(archive, members);
}
