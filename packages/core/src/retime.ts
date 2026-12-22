/**
 * Progress and time estimates, put right once the rewritten file has been simulated.
 *
 * Two things in a sliced file carry the slicer's idea of the print time:
 *  - `M73 P<percent> R<minutes>` lines through the file. On the U1, klippy reads only P
 *    (`klippy/extras/display_status.py` cmd_M73: the progress Moonraker and the screen show);
 *    R is not read by Klipper, and whether Snapmaker's screen reads it is unknown. Both are
 *    rewritten, each changed line marked with its sliced values like any other change.
 *  - The estimate comment near the end (`; estimated printing time (normal mode) = 18m 31s`).
 *    Moonraker's metadata parser reads the print time from that line. The sliced value is
 *    kept in the `; hush:` header, written by `rewrite`, so the line itself stays in the
 *    exact form the readers expect.
 * The slicer's first-layer estimate is left as sliced: it reads 18 or 19 s in every sample
 * print whatever its first layer takes, so it measures something other than that layer.
 */
import type { PlannedMove } from '@u1-hush/sim';
import { ByteWriter, CR, K_M73, LF, LineParser, S_P, S_R, asciiText, fmt } from './gline.js';
import { CHANGE_MARK, HEADER_PREFIX } from './marker.js';

/** The slicer's estimate comments Hush keeps up to date, and the header key that keeps each sliced value. */
export const ESTIMATE_FIELDS: ReadonlyArray<{ prefix: string; key: string }> = [{ prefix: '; estimated printing time (normal mode) = ', key: 'sliced_print_time' }];

function startsWith(b: Uint8Array, s: number, e: number, text: string): boolean {
  if (e - s < text.length) return false;
  for (let i = 0; i < text.length; i++) if (b[s + i] !== text.charCodeAt(i)) return false;
  return true;
}

function printable(text: string): boolean {
  return /^[\x20-\x7e]*$/.test(text);
}

/**
 * The value of each estimate field the file has exactly once, keyed by header key. A field
 * that appears more than once is left alone: one header value could not restore both.
 */
export function readEstimates(source: Uint8Array): Map<string, string> {
  const n = source.length;
  const found = new Map<string, string>();
  const repeated = new Set<string>();
  let p = source.indexOf(59);
  while (p >= 0) {
    if (p === 0 || source[p - 1] === LF) {
      const nl = source.indexOf(LF, p);
      let le = nl < 0 ? n : nl;
      if (le > p && source[le - 1] === CR) le--;
      for (const field of ESTIMATE_FIELDS) {
        if (!startsWith(source, p, le, field.prefix)) continue;
        if (found.has(field.key)) repeated.add(field.key);
        found.set(field.key, asciiText(source, p + field.prefix.length, le));
      }
      if (nl < 0) break;
      p = source.indexOf(59, nl + 1);
    } else {
      p = source.indexOf(59, p + 1);
    }
  }
  for (const key of repeated) found.delete(key);
  for (const [key, value] of found) if (!printable(value) || value.length === 0) found.delete(key);
  return found;
}

/** Header lines that keep the sliced estimates: `sliced_print_time=18m 31s`. */
export function estimateHeaderLines(estimates: Map<string, string>): string[] {
  const lines: string[] = [];
  for (const field of ESTIMATE_FIELDS) {
    const value = estimates.get(field.key);
    if (value !== undefined) lines.push(`${field.key}=${value}`);
  }
  return lines;
}

/** The sliced estimates recorded in a file's `; hush:` header, keyed by header key. */
export function headerEstimates(headerLines: ReadonlyArray<string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of headerLines) {
    for (const field of ESTIMATE_FIELDS) {
      if (line.startsWith(`${field.key}=`)) out.set(field.key, line.slice(field.key.length + 1));
    }
  }
  return out;
}

/** Seconds as the slicer writes them (Orca `get_time_dhms`): "1d 2h 3m 4s", "1h 0m 23s", "18m 31s", "18s". */
export function dhms(seconds: number): string {
  let t = Math.max(0, Math.floor(seconds));
  const days = Math.floor(t / 86400);
  t -= days * 86400;
  const hours = Math.floor(t / 3600);
  t -= hours * 3600;
  const minutes = Math.floor(t / 60);
  t -= minutes * 60;
  if (days > 0) return `${days}d ${hours}h ${minutes}m ${t}s`;
  if (hours > 0) return `${hours}h ${minutes}m ${t}s`;
  if (minutes > 0) return `${minutes}m ${t}s`;
  return `${t}s`;
}

/** True for an `M73` line with P or R, which `parser` has then read. */
function isProgressLine(parser: LineParser, source: Uint8Array, start: number, end: number): boolean {
  // Only lines that start with M73 can be one; checking the first bytes skips the parser elsewhere.
  let s = start;
  while (s < end && (source[s] === 32 || source[s] === 9)) s++;
  if ((source[s] !== 77 && source[s] !== 109) || source[s + 1] !== 55 || source[s + 2] !== 51) return false;
  return parser.parse(source, start, end) === K_M73 && (parser.has & ((1 << S_P) | (1 << S_R))) !== 0;
}

/**
 * When each `M73` line of a file is reached, from a simulation of that file: the end of the
 * last move issued before the line. Klipper reads a line as soon as the lines before it are
 * queued, well before the moves after it, so a wait that follows the line (heating, the
 * start routine) is not counted as done. Pass `onMove` to the simulation, then call `times`.
 */
export class ProgressClock {
  /** 1-based line numbers of the `M73` lines that have P or R. */
  readonly lines: number[] = [];
  private readonly at: number[] = [];
  private next = 0;
  private lastEnd = 0;

  constructor(source: Uint8Array) {
    const n = source.length;
    const P = new LineParser();
    let pos = 0;
    let lineNo = 0;
    while (pos < n) {
      lineNo++;
      const nl = source.indexOf(LF, pos);
      let le = nl < 0 ? n : nl;
      if (le > pos && source[le - 1] === CR) le--;
      if (isProgressLine(P, source, pos, le)) this.lines.push(lineNo);
      pos = nl < 0 ? n : nl + 1;
    }
  }

  readonly onMove = (move: PlannedMove): void => {
    const lines = this.lines;
    while (this.next < lines.length && (lines[this.next] as number) < move.line) {
      this.at[this.next++] = this.lastEnd;
    }
    this.lastEnd = move.startTime + move.accelT + move.cruiseT + move.decelT;
  };

  /** Seconds from print start at which each line is reached; lines after the last move get `total`. */
  times(total: number): number[] {
    const out = this.at.slice(0, this.next);
    while (out.length < this.lines.length) out.push(total);
    return out;
  }
}

export interface RetimeResult {
  output: Uint8Array;
  /** `M73` lines whose values changed. */
  linesChanged: number;
}

/**
 * Write the predicted progress into a rewritten file: each `M73` line gets the percent done
 * and minutes left at the time it is reached, and each estimate comment whose sliced value
 * the header keeps gets the predicted time. `times` is what a `ProgressClock` of the same
 * moves gave, one for each `M73` line that has P or R; `total` is predicted seconds.
 * Returns the input itself when nothing changes.
 */
export function retime(source: Uint8Array, times: ReadonlyArray<number>, total: number): RetimeResult {
  const n = source.length;
  const kept = new Set<string>();
  // The header sits at the top; the keys it holds decide which estimate lines may change.
  {
    let pos = 0;
    while (pos < n) {
      const nl = source.indexOf(LF, pos);
      let le = nl < 0 ? n : nl;
      if (le > pos && source[le - 1] === CR) le--;
      if (source[pos] !== 59) break;
      if (startsWith(source, pos, le, HEADER_PREFIX)) {
        const text = asciiText(source, pos + HEADER_PREFIX.length, le).trim();
        for (const field of ESTIMATE_FIELDS) if (text.startsWith(`${field.key}=`)) kept.add(field.key);
      }
      pos = nl < 0 ? n : nl + 1;
    }
  }
  const estimateText = new Map<string, string>();
  if (kept.has('sliced_print_time')) estimateText.set('sliced_print_time', dhms(total));

  const out = new ByteWriter(n + 4096);
  const P = new LineParser();
  let copied = 0;
  let changed = 0;
  let touched = false;
  const flushTo = (at: number): void => {
    if (at > copied) {
      out.copy(source, copied, at);
      copied = at;
    }
  };

  let k = 0;
  let pos = 0;
  while (pos < n) {
    const nl = source.indexOf(LF, pos);
    let le = nl < 0 ? n : nl;
    if (le > pos && source[le - 1] === CR) le--;

    if (k < times.length && isProgressLine(P, source, pos, le)) {
      const t = times[k] as number;
      k++;
      const percent = total > 0 ? Math.min(100, Math.max(0, Math.floor((100 * t) / total))) : 100;
      const minutes = Math.max(0, Math.round((total - t) / 60));
      const edits: Array<{ slot: number; key: string; value: number }> = [];
      if (P.has & (1 << S_P) && P.val[S_P] !== percent) edits.push({ slot: S_P, key: 'P', value: percent });
      if (P.has & (1 << S_R) && P.val[S_R] !== minutes) edits.push({ slot: S_R, key: 'R', value: minutes });
      if (edits.length > 0) {
        edits.sort((a, b) => (P.vs[a.slot] as number) - (P.vs[b.slot] as number));
        const record: string[] = [];
        for (const e of edits) {
          flushTo(P.vs[e.slot] as number);
          out.text(fmt(e.value));
          copied = P.ve[e.slot] as number;
          record.push(`${e.key}=${asciiText(source, P.vs[e.slot] as number, P.ve[e.slot] as number)}`);
        }
        flushTo(le);
        out.text(CHANGE_MARK);
        out.text(record.join(' '));
        changed++;
        touched = true;
      }
    } else if (estimateText.size > 0 && source[pos] === 59) {
      for (const field of ESTIMATE_FIELDS) {
        const text = estimateText.get(field.key);
        if (text === undefined || !startsWith(source, pos, le, field.prefix)) continue;
        const from = pos + field.prefix.length;
        if (asciiText(source, from, le) !== text) {
          flushTo(from);
          out.text(text);
          copied = le;
          touched = true;
        }
      }
    }
    pos = nl < 0 ? n : nl + 1;
  }
  if (!touched) return { output: source, linesChanged: 0 };
  flushTo(n);
  return { output: out.finish(), linesChanged: changed };
}
