/**
 * What an owner wants to know before a changed file goes near the printer: is it still my print?
 * Asked of `checkInvariants`, which shares no code with the rewriter, and of `unhush`.
 */
import { indexGcode } from '@u1-hush/sim';
import { asciiText, CR, LF } from './gline.js';
import { checkInvariants } from './invariants.js';
import { INSERT_SUFFIX, isHushed } from './marker.js';
import type { InvariantViolation } from './types.js';
import { unhush } from './unhush.js';
import { waitOf } from './wait.js';

export interface FileProof {
  /** Every rule holds and undo gives the sliced file back. */
  ok: boolean;
  /** What does not hold, the first hundred. */
  violations: InvariantViolation[];
  /** Undo gives the sliced file back byte for byte. */
  givesBack: boolean;
  lines: number;
  moves: number;
  changed: number;
  added: number;
  /** Seconds it stands still before its first command, when it was made to wait. */
  waitSeconds: number | null;
}

/** The lines of a wait, which does nothing but count down with the heaters off. */
const WAITING = /^(?:TURN_OFF_HEATERS|SET_DISPLAY_TEXT(?: MSG="[^"\n]*")?|M73 P0 R\d+|G4 P(\d+))$/;

/** The file without its wait, and what is wrong with the wait. */
function takeWait(quiet: Uint8Array, seconds: number): { rest: Uint8Array; violations: InvariantViolation[]; lines: number } {
  const violations: InvariantViolation[] = [];
  let from = -1;
  let to = 0;
  let dwelt = 0;
  let lines = 0;
  for (let pos = 0; pos < quiet.length; ) {
    const nl = quiet.indexOf(LF, pos);
    const next = nl < 0 ? quiet.length : nl + 1;
    let end = nl < 0 ? quiet.length : nl;
    if (end > pos && quiet[end - 1] === CR) end--;
    const text = asciiText(quiet, pos, end);
    if (text.endsWith(INSERT_SUFFIX)) {
      const command = text.slice(0, -INSERT_SUFFIX.length);
      const known = WAITING.exec(command);
      if (!known) violations.push({ code: 'wait-does-more', message: `The wait has a line that does more than wait: "${command}".` });
      dwelt += Number(known?.[1] ?? 0) / 1000;
      if (from < 0) from = pos;
      lines++;
      to = next;
    } else if (from >= 0 || (text.trim() !== '' && !text.startsWith(';'))) break;
    pos = next;
  }
  if (Math.abs(dwelt - seconds) > 0.5) violations.push({ code: 'wait-length', message: `The file says it waits ${seconds} s, and its lines wait ${dwelt} s.` });
  if (from < 0) return { rest: quiet, violations, lines };
  const rest = new Uint8Array(quiet.length - (to - from));
  rest.set(quiet.subarray(0, from));
  rest.set(quiet.subarray(to), from);
  return { rest, violations, lines };
}

/** Null for a file that was edited since, which `unhush` refuses. */
function undone(quiet: Uint8Array): Uint8Array | null {
  try {
    return isHushed(quiet) ? unhush(quiet) : quiet;
  } catch {
    return null;
  }
}

function sameBytes(a: Uint8Array | null, b: Uint8Array): boolean {
  if (a?.length !== b.length) return false;
  for (let i = 0; i < b.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Whether `quiet` is still the print in `sliced`. With `quietLayers`, the plan, every other layer has to be as sliced. */
export function proveFile(sliced: Uint8Array, quiet: Uint8Array, quietLayers?: readonly boolean[]): FileProof {
  const waitSeconds = waitOf(quiet);
  const wait = waitSeconds === null ? null : takeWait(quiet, waitSeconds);
  const index = indexGcode(sliced);
  const { ok, violations, checked } = checkInvariants(sliced, wait?.rest ?? quiet, { index, ...(quietLayers ? { quietLayers } : {}) });
  const givesBack = sameBytes(undone(quiet), sliced);
  const all = [...(wait?.violations ?? []), ...violations];
  return {
    ok: ok && givesBack && all.length === 0,
    violations: all,
    givesBack,
    lines: checked.lines,
    moves: checked.motionLines,
    changed: checked.changedLines,
    added: checked.insertedLines + (wait?.lines ?? 0),
    waitSeconds,
  };
}

/** The answer in the words of an owner. `clock` writes a length of time. */
export function proofLines(proof: FileProof, duration: (seconds: number) => string): string[] {
  const count = (n: number): string => n.toLocaleString('en-US');
  return [
    ...(proof.waitSeconds === null ? [] : [`It first stands still for ${duration(proof.waitSeconds)} with the heaters off, and does nothing else in that time.`]),
    `The same path: all ${count(proof.moves)} moves go to the same places in the same order.`,
    'The same plastic: each of them lays down as much as sliced.',
    'The same temperatures, flow, tools and pauses.',
    'Never faster: no speed, acceleration or fan is above what you sliced.',
    'After the print the printer has its own limits back.',
    `Undo gives your sliced file back, byte for byte. ${count(proof.changed)} of its ${count(proof.lines)} lines were changed and ${count(proof.added)} added.`,
  ];
}
