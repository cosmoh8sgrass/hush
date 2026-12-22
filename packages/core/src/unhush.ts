/**
 * Undo of the rewriter. Everything needed is in the file's own `; hush` marks
 * (see marker.ts), so the sliced file comes back byte for byte.
 */
import {
  AX_F,
  ByteWriter,
  CR,
  K_COVER,
  K_LIMIT,
  K_M106,
  K_M204,
  K_M73,
  K_MOVE,
  K_ZACCEL,
  K_ZVEL,
  LF,
  LineParser,
  S_A,
  S_A2D,
  S_ACCEL,
  S_F,
  S_FAN_SPEED,
  S_P,
  S_R,
  S_S,
  S_SCV,
  S_T,
  asciiText,
} from './gline.js';
import { HushError } from './errors.js';
import { HEADER_PREFIX, RECORDS, findHeaderSlot } from './marker.js';
import { ESTIMATE_FIELDS, headerEstimates } from './retime.js';
import type { HushHeader } from './types.js';

const SEMI = 59;
const SP = 32;
// "; hush+" and "; hush " as bytes after the semicolon.
const TAIL_INSERT = ' hush+';
const TAIL_CHANGE = ' hush ';

function matches(b: Uint8Array, at: number, end: number, text: string): boolean {
  if (end - at < text.length) return false;
  for (let i = 0; i < text.length; i++) if (b[at + i] !== text.charCodeAt(i)) return false;
  return true;
}

/** Slot of the parsed line that a record key refers to, or -1. */
function slotOf(kind: number, key: string): number {
  switch (kind) {
    case K_MOVE:
      return key === 'F' ? S_F : -1;
    case K_M106:
      return key === 'S' ? S_S : -1;
    case K_M204:
      return key === 'S' ? S_S : key === 'P' ? S_P : key === 'T' ? S_T : -1;
    case K_LIMIT:
      return key === 'ACCEL' ? S_ACCEL : key === 'ACCEL_TO_DECEL' ? S_A2D : key === 'SQUARE_CORNER_VELOCITY' ? S_SCV : -1;
    case K_ZACCEL:
      return key === 'A' ? S_A : -1;
    case K_ZVEL:
      return key === 'V' ? S_A : -1;
    case K_COVER:
      return key === 'FAN_SPEED' ? S_FAN_SPEED : -1;
    case K_M73:
      return key === 'P' ? S_P : key === 'R' ? S_R : -1;
    default:
      return -1;
  }
}

/**
 * Restore the file Hush was given. A file without Hush marks comes back unchanged.
 * Throws if a mark no longer matches its line, which means the file was edited after
 * Hush wrote it and an exact restore is not possible.
 */
export function unhush(source: Uint8Array): Uint8Array {
  const n = source.length;
  const out = new ByteWriter(n);
  const P = new LineParser();
  let copied = 0;
  const flushTo = (at: number): void => {
    if (at > copied) {
      out.copy(source, copied, at);
      copied = at;
    }
  };

  const starts: number[] = [];
  const ends: number[] = [];
  const texts: string[] = [];
  let touched = false;
  // Sliced values of the slicer's estimate comments, from the header, which comes first.
  const headerLines: string[] = [];
  let estimates: Map<string, string> | null = null;
  let estimatesFrom = 0;
  // Set when the last line of the file is one Hush added without a line ending: the
  // line ending in front of it was Hush's too.
  let openTail = false;

  let pos = 0;
  let lineNo = 0;
  while (pos < n) {
    lineNo++;
    const nl = source.indexOf(LF, pos);
    const next = nl < 0 ? n : nl + 1;
    let le = nl < 0 ? n : nl;
    if (le > pos && source[le - 1] === CR) le--;

    let semi = -1;
    for (let q = le - 1; q >= pos; q--) {
      if (source[q] === SEMI) {
        semi = q;
        break;
      }
    }
    if (semi < 0) {
      pos = next;
      continue;
    }

    const added = semi > pos && source[semi - 1] === SP && le - semi === 1 + TAIL_INSERT.length && matches(source, semi + 1, le, TAIL_INSERT);
    const header = matches(source, pos, le, HEADER_PREFIX);
    if (header) headerLines.push(asciiText(source, pos + HEADER_PREFIX.length, le).trim());
    if (added || header) {
      flushTo(pos);
      copied = next;
      openTail = nl < 0;
      touched = true;
      pos = next;
      continue;
    }

    if (source[pos] === SEMI && headerLines.length > 0) {
      let restored = false;
      for (const field of ESTIMATE_FIELDS) {
        if (!matches(source, pos, le, field.prefix)) continue;
        if (estimates === null || estimatesFrom !== headerLines.length) {
          estimates = headerEstimates(headerLines);
          estimatesFrom = headerLines.length;
        }
        const value = estimates.get(field.key);
        if (value === undefined) continue;
        flushTo(pos + field.prefix.length);
        out.text(value);
        copied = le;
        touched = true;
        restored = true;
      }
      if (restored) {
        openTail = false;
        pos = next;
        continue;
      }
    }

    const recordText =
      semi > pos && source[semi - 1] === SP && matches(source, semi + 1, le, TAIL_CHANGE)
        ? asciiText(source, semi + 1 + TAIL_CHANGE.length, le)
        : '';
    // A comment that merely starts with the word "hush" is the slicer's or the user's, not a record.
    if (RECORDS.test(recordText)) {
      const contentEnd = semi - 1;
      const kind = P.parse(source, pos, contentEnd);
      const records = recordText.split(' ');
      let count = 0;
      const fail = (): never => {
        throw new HushError(
          'edited-after-hush',
          `Line ${lineNo} carries a Hush record that no longer matches it. The file was edited after Hush wrote it, so it cannot be restored exactly.`,
        );
      };
      const put = (start: number, end: number, text: string): void => {
        let i = count++;
        while (i > 0 && (starts[i - 1] as number) > start) {
          starts[i] = starts[i - 1] as number;
          ends[i] = ends[i - 1] as number;
          texts[i] = texts[i - 1] as string;
          i--;
        }
        starts[i] = start;
        ends[i] = end;
        texts[i] = text;
      };
      const present = (slot: number): boolean => (kind === K_MOVE ? (P.axes & AX_F) !== 0 : (P.has & (1 << slot)) !== 0);
      for (const record of records) {
        if (record.endsWith('+')) {
          const slot = slotOf(kind, record.slice(0, -1));
          if (slot < 0 || !present(slot)) fail();
          const key = P.ks[slot] as number;
          // The word was appended as " F123": take the space back out with it.
          if (key <= pos || source[key - 1] !== SP) fail();
          put(key - 1, P.ve[slot] as number, '');
          continue;
        }
        const eq = record.indexOf('=');
        if (eq <= 0) fail();
        const key = record.slice(0, eq);
        let value = record.slice(eq + 1);
        const slot = slotOf(kind, key);
        if (slot < 0 || !present(slot) || value.length === 0) fail();
        if (kind === K_LIMIT && slot === S_ACCEL) {
          const slash = value.indexOf('/');
          if (slash >= 0) {
            if (!present(S_A2D)) fail();
            put(P.vs[S_A2D] as number, P.ve[S_A2D] as number, value.slice(slash + 1));
            value = value.slice(0, slash);
          }
        }
        put(P.vs[slot] as number, P.ve[slot] as number, value);
      }
      for (let i = 0; i < count; i++) {
        flushTo(starts[i] as number);
        out.text(texts[i] as string);
        copied = ends[i] as number;
      }
      flushTo(contentEnd);
      copied = le;
      touched = true;
    }
    openTail = false;
    pos = next;
  }

  if (!touched) return source;
  flushTo(n);
  if (openTail) {
    if (out.last() === LF) {
      out.truncate(out.beforeLast() === CR ? 2 : 1);
    }
  }
  return out.finish();
}

/** The `; hush:` block of a processed file, or null for a file Hush has not touched. */
export function readHushHeader(source: Uint8Array): HushHeader | null {
  if (!findHeaderSlot(source).hushed) return null;
  const n = source.length;
  const lines: string[] = [];
  let pos = 0;
  let first = true;
  while (pos < n) {
    const nl = source.indexOf(LF, pos);
    const next = nl < 0 ? n : nl + 1;
    let le = nl < 0 ? n : nl;
    if (le > pos && source[le - 1] === CR) le--;
    let s = pos;
    if (first && n >= 3 && source[0] === 0xef && source[1] === 0xbb && source[2] === 0xbf) s += 3;
    first = false;
    while (s < le && (source[s] === SP || source[s] === 9)) s++;
    if (s < le && source[s] !== SEMI) break;
    if (matches(source, s, le, HEADER_PREFIX)) lines.push(asciiText(source, s + HEADER_PREFIX.length, le).trim());
    pos = next;
  }
  let version = '';
  for (const line of lines) {
    const m = /^version=(\S+)/.exec(line);
    if (m) {
      version = m[1] as string;
      break;
    }
  }
  return { version, lines };
}
