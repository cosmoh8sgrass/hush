/**
 * The marks Hush leaves in a file. They are the whole undo record: `unhush` needs
 * nothing else to give back the sliced file byte for byte.
 *
 *   changed line   G1 X10 Y10 F12000 ; hush F=30000
 *                  G1 Z.65 F30000 ; hush F+                         (word added)
 *                  SET_VELOCITY_LIMIT ACCEL=2500 ACCEL_TO_DECEL=1250 ; hush ACCEL=10000/5000
 *                  M106 P2 S127 ; hush S=178
 *                  M73 P41 R12 ; hush P=33 R9
 *   added line     SET_MAX_Z_ACCEL A=200 ; hush+
 *   header line    ; hush: version=0.1.0 format=2
 *                  ; hush: sliced_print_time=18m 31s   (the slicer's estimate comment, see retime.ts)
 */
import { LF } from './gline.js';

export const HUSH_VERSION = '0.1.0';
/** Bumped when the marks change in a way an older `unhush` could not read. */
export const HUSH_FORMAT = 2;

export const HEADER_PREFIX = '; hush:';
export const INSERT_SUFFIX = ' ; hush+';
export const CHANGE_MARK = ' ; hush ';

const HEADER_BLOCK_END = '; HEADER_BLOCK_END';

function startsWithText(b: Uint8Array, s: number, e: number, text: string): boolean {
  if (e - s < text.length) return false;
  for (let i = 0; i < text.length; i++) if (b[s + i] !== text.charCodeAt(i)) return false;
  return true;
}

export interface HeaderSlot {
  /** Offset of the line start where the `; hush:` block goes; the file length means "append". */
  insertAt: number;
  /** True when the file already has a `; hush:` block. */
  hushed: boolean;
}

/**
 * Where the header block goes: straight after `; HEADER_BLOCK_END`, or at the top of a
 * file without one. Only the leading comment lines are read, so this is cheap on any file.
 */
export function findHeaderSlot(src: Uint8Array): HeaderSlot {
  const n = src.length;
  const bom = n >= 3 && src[0] === 0xef && src[1] === 0xbb && src[2] === 0xbf;
  let insertAt = -1;
  let fallback = 0;
  let hushed = false;
  let pos = 0;
  let first = true;
  while (pos < n) {
    const nl = src.indexOf(LF, pos);
    const next = nl < 0 ? n : nl + 1;
    let le = nl < 0 ? n : nl;
    if (le > pos && src[le - 1] === 13) le--;
    let s = first && bom ? pos + 3 : pos;
    // A byte-order mark has to stay the first thing in the file.
    if (first && bom) fallback = next;
    first = false;
    while (s < le && (src[s] === 32 || src[s] === 9)) s++;
    if (s < le) {
      if (src[s] !== 59) break;
      if (startsWithText(src, s, le, HEADER_PREFIX)) hushed = true;
      let e = le;
      while (e > s && (src[e - 1] === 32 || src[e - 1] === 9)) e--;
      if (insertAt < 0 && e - s === HEADER_BLOCK_END.length && startsWithText(src, s, e, HEADER_BLOCK_END)) {
        insertAt = next;
      }
    }
    pos = next;
  }
  return { insertAt: insertAt < 0 ? fallback : insertAt, hushed };
}

/** One or more records: `KEY=value` (a value Hush replaced) or `KEY+` (a word Hush added). */
export const RECORDS = /^[A-Z_]+(?:\+|=[^\s;]+)(?: [A-Z_]+(?:\+|=[^\s;]+))*$/;

/**
 * True when any line carries a mark `unhush` would act on: a header line, an added line or
 * a change record. Hops from semicolon to semicolon, so it costs little on a clean file.
 */
export function hasHushMarks(source: Uint8Array): boolean {
  const n = source.length;
  let p = source.indexOf(59);
  while (p >= 0) {
    // "; hush" then ":", "+" or " ".
    if (source[p + 1] === 32 && source[p + 2] === 104 && source[p + 3] === 117 && source[p + 4] === 115 && source[p + 5] === 104) {
      const c = source[p + 6];
      const lineStart = p === 0 || source[p - 1] === LF;
      if (c === 58 && lineStart) return true;
      if (!lineStart && source[p - 1] === 32) {
        let le = source.indexOf(LF, p);
        if (le < 0) le = n;
        if (le > p && source[le - 1] === 13) le--;
        if (c === 43 && le === p + 7) return true;
        if (c === 32) {
          let record = '';
          for (let i = p + 7; i < le; i++) record += String.fromCharCode(source[i] as number);
          if (RECORDS.test(record)) return true;
        }
      }
    }
    p = source.indexOf(59, p + 1);
  }
  return false;
}

/**
 * True when Hush has already processed this file. The header block says so; the scan for
 * marks also catches a file whose header another tool has stripped.
 */
export function isHushed(source: Uint8Array): boolean {
  return findHeaderSlot(source).hushed || hasHushMarks(source);
}
