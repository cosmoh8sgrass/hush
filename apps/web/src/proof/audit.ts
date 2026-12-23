import type { QuietPolicy } from '@u1-hush/core';
import { simulate, U1_MACHINE_BATCH, type PlannedMove } from '@u1-hush/sim';

/** How a move stands to the limits. */
export const WITHIN = 0;
export const OVER = 1;
/** Made by a routine of the printer that no print file can slow. */
export const UNJUDGED = 2;

/** The planned moves of one file, held against a level's limits. */
export interface Count {
  /** Planned speed of every move but the retracting and priming ones, mm/s, in the order of the print. */
  speeds: Float32Array;
  /** `WITHIN`, `OVER` or `UNJUDGED`, for each of them. */
  marks: Uint8Array;
  over: number;
  unjudged: number;
  /** The first move over a limit. */
  first: { line: number; speed: number; accel: number } | null;
  /** Lines of the file whose travel is long enough to get past the level's top speed, if it were allowed to. */
  longTravels: number[];
  /** First layer to the end of the print, heating not counted. */
  seconds: number;
}

/** Room for the last digit of a calculation, as in `verify/matrix.py`. */
const over = (value: number, limit: number | null): boolean => limit !== null && value > limit * (1 + 1e-6) + 1e-6;

/**
 * The rules of the check in `verify/matrix.py`, which reads the moves Snapmaker's firmware planned.
 * This one reads the moves Hush's own planner planned, so the two counts can be put side by side.
 */
function judge(move: PlannedMove, limits: QuietPolicy): number {
  if (move.origin === 'pre-extrude') return UNJUDGED;
  // The dock's acceleration is set in the printer's configuration, so only the speed can be held to a limit.
  if (move.origin !== 'file') return over(move.cruiseV, limits.dockSpeed) ? OVER : WITHIN;
  const [dx, dy, dz, de] = move.delta;
  if ((dx !== 0 || dy !== 0) && over(move.cruiseV, de > 0 ? limits.printSpeed : limits.travelSpeed)) return OVER;
  if (over(move.accel, limits.accel)) return OVER;
  const share = Math.abs(dz) / move.distance;
  return over(move.cruiseV * share, limits.zVelocity) || over(move.accel * share, limits.zAccel) ? OVER : WITHIN;
}

/** Plans the whole file and holds every move to `limits`. */
export function countMoves(gcode: Uint8Array, limits: QuietPolicy): Count {
  let speeds = new Float32Array(1 << 15);
  let marks = new Uint8Array(1 << 15);
  let used = 0;
  let started = false;
  const count = { over: 0, unjudged: 0, first: null as Count['first'] };
  const longTravels: number[] = [];
  const { travelSpeed, accel } = limits;
  // The firmware's look-ahead counts on half of the acceleration (the slicer's ACCEL_TO_DECEL) to get up to a speed and down again.
  const enough = travelSpeed === null || accel === null ? Infinity : (1.2 * travelSpeed ** 2) / (accel / 2);
  const sim = simulate(gcode, {
    machine: U1_MACHINE_BATCH,
    onMove: (move) => {
      started ||= move.layer >= 0;
      const [dx, dy, dz, de] = move.delta;
      // Retracting and priming moves nothing but filament, and Hush leaves both as sliced.
      if (!started || (move.origin === 'file' && dx === 0 && dy === 0 && dz === 0)) return;
      if (used === speeds.length) {
        const [moreSpeeds, moreMarks] = [new Float32Array(used * 2), new Uint8Array(used * 2)];
        moreSpeeds.set(speeds);
        moreMarks.set(marks);
        [speeds, marks] = [moreSpeeds, moreMarks];
      }
      const mark = judge(move, limits);
      if (mark === UNJUDGED) count.unjudged++;
      if (mark === OVER) {
        count.over++;
        count.first ??= { line: move.line, speed: move.cruiseV, accel: move.accel };
      }
      if (move.origin === 'file' && de === 0 && dz === 0 && move.distance > enough) longTravels.push(move.line);
      speeds[used] = move.cruiseV;
      marks[used++] = mark;
    },
  });
  return { ...count, longTravels, speeds: speeds.slice(0, used), marks: marks.slice(0, used), seconds: sim.layers.reduce((sum, layer) => sum + layer.stats.time, 0) };
}

/** A quiet file with the sliced speed put back on one line, which is what a fault in Hush would look like. */
export interface Spoiled {
  output: Uint8Array;
  line: number;
  was: string;
  now: string;
}

/** Spoils one of `lines` that Hush slowed by its own speed: the one nearest the middle of the print, where it is seen best. */
export function spoil(quiet: Uint8Array, lines: number[]): Spoiled | null {
  const starts = [0];
  for (let at = quiet.indexOf(10); at >= 0; at = quiet.indexOf(10, at + 1)) starts.push(at + 1);
  const middle = starts.length / 2;
  for (const line of [...lines].sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))) {
    const from = starts[line - 1]!;
    const end = (starts[line] ?? quiet.length + 1) - 1;
    const was = new TextDecoder().decode(quiet.subarray(from, end));
    const now = was.replace(/F[\d.]+(?= ; hush F=([\d.]+))/, 'F$1');
    if (now === was) continue;
    const text = new TextEncoder().encode(now);
    const output = new Uint8Array(quiet.length + text.length - (end - from));
    output.set(quiet.subarray(0, from));
    output.set(text, from);
    output.set(quiet.subarray(end), from + text.length);
    return { output, line, was, now };
  }
  return null;
}

/** How many bytes from the start are the same. */
export function sameBytes(a: Uint8Array, b: Uint8Array): number {
  const length = Math.min(a.length, b.length);
  let i = 0;
  while (i < length && a[i] === b[i]) i++;
  return i;
}
