/** What every rewritten file must satisfy, whether it came from the slicer or from `fuzz.ts`. */
import { indexGcode, simulate } from '@u1-hush/sim';
import { expect } from 'vitest';
import { checkInvariants } from '../src/invariants.js';
import { dhms } from '../src/retime.js';
import type { HushReport, HushResult, QuietPolicy } from '../src/types.js';
import { unhush } from '../src/unhush.js';

export function same(a: Uint8Array, b: Uint8Array): boolean {
  return Buffer.from(a.buffer, a.byteOffset, a.length).equals(Buffer.from(b.buffer, b.byteOffset, b.length));
}

export function latin1(data: Uint8Array): string {
  return Buffer.from(data.buffer, data.byteOffset, data.length).toString('latin1');
}

const FIELDS = ['start', 'cruise', 'end', 'accel', 'distance'] as const;

/** Start, cruise and end speed, acceleration and length of every planned move, in order. */
export function speeds(bytes: Uint8Array): Float64Array {
  const out: number[] = [];
  simulate(bytes, {
    onMove: (move) => {
      out.push(move.startV, move.cruiseV, move.endV, move.accel, move.distance);
    },
  });
  return Float64Array.from(out);
}

/**
 * Moves that run faster than sliced anywhere: a higher speed at either end, which is a
 * corner taken faster, a higher acceleration, or a higher cruise speed. Hush only ever
 * slows the printer, so the list must be empty.
 *
 * One cruise rise is the firmware's and not Hush's: Klipper's look-ahead smoothing
 * (klippy/toolhead.py LookAheadQueue.flush, min_cruise_ratio) can hold a short move below
 * the top speed its own ends and acceleration allow, and whether it does depends on the
 * corners before it. Slowing an earlier corner can lift that hold, so the move reaches
 * that top speed. Such a rise is allowed only up to the speed the sliced move's own ends,
 * acceleration and length allow, and both ends must still be no faster than sliced.
 */
export function fasterThanSliced(sliced: Float64Array, rewritten: Float64Array): string[] {
  const n = FIELDS.length;
  if (sliced.length !== rewritten.length) return [`${rewritten.length / n} moves instead of ${sliced.length / n}`];
  const found: string[] = [];
  const above = (now: number, was: number): boolean => now > was * (1 + 1e-6) + 1e-6;
  for (let m = 0; m < sliced.length && found.length < 5; m += n) {
    for (let f = 0; f < n - 1; f++) {
      const was = sliced[m + f]!;
      const now = rewritten[m + f]!;
      if (!above(now, was)) continue;
      if (f === 1) {
        const start = sliced[m]!;
        const end = sliced[m + 2]!;
        const reachable = Math.sqrt((start * start + end * end) / 2 + sliced[m + 3]! * sliced[m + 4]!);
        if (!above(now, reachable)) continue;
      }
      found.push(`move ${m / n} ${FIELDS[f]} ${now.toFixed(3)} > ${was.toFixed(3)}`);
    }
  }
  return found;
}

/**
 * The sliced file with that look-ahead smoothing switched off. Its speeds are the most the sliced
 * limits allow at any point, so a stretch of several moves the smoothing no longer holds back may
 * reach them and no more. Limits near the sliced ones meet such stretches; the built-in levels do
 * not, and are held to `fasterThanSliced` alone.
 */
export function unsmoothed(source: Uint8Array): Uint8Array {
  const text = latin1(source).replace(/ ACCEL_TO_DECEL=[\d.]+/g, '');
  return new Uint8Array(Buffer.from(`SET_VELOCITY_LIMIT MINIMUM_CRUISE_RATIO=0\n${text}`, 'latin1'));
}

/**
 * The sliced file as it runs when every tool change primes its filament, which leaves 10,000 mm/s²
 * behind. A filament that is primed already skips that (lava/fluidd.cfg), as `simulate` assumes, and
 * the file does not say which; with either one the corners into the next Z move differ.
 */
export function primed(source: Uint8Array): Uint8Array {
  const text = latin1(source).replace(/^\s*SM_PRINT_PREEXTRUDE_FILAMENT[^\n]*\n/gm, '$&SET_VELOCITY_LIMIT ACCEL=10000\n');
  return new Uint8Array(Buffer.from(`SET_VELOCITY_LIMIT ACCEL=10000\n${text}`, 'latin1'));
}

/** `sliced`, with each speed raised to `free`'s. Acceleration and length stay the sliced ones. */
export function atMost(sliced: Float64Array, free: Float64Array): Float64Array {
  expect(free.length).toBe(sliced.length);
  return sliced.map((value, i) => (i % FIELDS.length < 3 ? Math.max(value, free[i] as number) : value));
}

/**
 * Moves across the plate that a quiet layer still asks to run at a speed its level avoids, read from
 * the lines of the file alone. Exempt, as documented: an outer wall that is protected, a move that
 * pulls filament back (its speed is also the speed of the retract), and the end of a file that has
 * no PRINT_END.
 */
export function atAvoidedSpeeds(output: Uint8Array, report: HushReport): string[] {
  const bands = new Map(report.policies.map(({ id, avoidSpeeds }) => [id as string, avoidSpeeds ?? []]));
  const found: string[] = [];
  let layer = -1;
  let feed = NaN;
  let outerWall = false;
  let at: [number, number] = [NaN, NaN];
  const last = report.endQuiet ? output.length : indexGcode(output).endBlock.byteStart;
  for (const [i, line] of latin1(output.subarray(0, last)).split(/\r?\n/).entries()) {
    if (line.startsWith(';LAYER_CHANGE')) layer++;
    else if (line.startsWith(';TYPE:')) outerWall = line.startsWith(';TYPE:Outer wall');
    else if (/^\s*PRINT_END/.test(line)) return found;
    const move = /^\s*G[0123]\s([^;]*)/.exec(line)?.[1];
    if (move === undefined) continue;
    const value = (axis: string): number => Number(new RegExp(`${axis}(-?[\\d.]+)`).exec(move)?.[1] ?? NaN);
    if (!Number.isNaN(value('F'))) feed = value('F');
    const before = at;
    at = [Number.isNaN(value('X')) ? at[0] : value('X'), Number.isNaN(value('Y')) ? at[1] : value('Y')];
    if ((Object.is(at[0], before[0]) && Object.is(at[1], before[1])) || value('E') < 0 || (outerWall && report.protectSurface && value('E') > 0)) continue;
    const avoided = bands.get(report.layers[layer]?.level ?? '') ?? [];
    if (avoided.some(({ from, to }) => feed > from * 60 && feed < to * 60)) found.push(`line ${i + 1} in layer ${layer}: ${line}`);
  }
  return found;
}

/** What every hush() result must satisfy, whatever the plan. */
export function checkResult(source: Uint8Array, result: HushResult, where: string): void {
  const report = result.report;
  const quietLayers = report.layers.map((l) => l.level !== 'normal');
  expect(checkInvariants(source, result.output, { index: result.before.index, quietLayers }).violations, where).toEqual([]);
  expect(same(unhush(result.output), source), `${where}: round trip`).toBe(true);
  expect(result.after.layers.length, where).toBe(result.before.layers.length);
  if (!quietLayers.some(Boolean)) return;

  // The highest limit of any level used, since the peaks are over all quiet layers.
  const policy = report.policies.reduce((high, p) => ({
    ...high,
    travelSpeed: Math.max(high.travelSpeed!, p.travelSpeed!),
    printSpeed: Math.max(high.printSpeed!, p.printSpeed!),
    accel: Math.max(high.accel!, p.accel!),
    zVelocity: Math.max(high.zVelocity!, p.zVelocity!),
    zAccel: Math.max(high.zAccel!, p.zAccel!),
  })) as QuietPolicy;
  const controlled = report.quietControlled;
  expect(controlled, where).not.toBeNull();
  const after = controlled!.after;
  const tolerance = 1 + 1e-6;
  expect(after.peakVelocity, `${where}: peak speed of controlled moves`).toBeLessThanOrEqual(Math.max(policy.travelSpeed!, policy.printSpeed!) * tolerance);
  expect(after.peakAccel, `${where}: peak acceleration of controlled moves`).toBeLessThanOrEqual(policy.accel! * tolerance);
  expect(after.zPeakVelocity, `${where}: peak Z speed`).toBeLessThanOrEqual(policy.zVelocity! * tolerance);
  expect(after.zPeakAccel, `${where}: peak Z acceleration`).toBeLessThanOrEqual(policy.zAccel! * tolerance);
  expect(report.aboveCaps.filter((g) => g.reason === 'other'), `${where}: moves above a cap with no reason`).toEqual([]);
  expect(atAvoidedSpeeds(result.output, report).slice(0, 3), `${where}: moves at a speed to avoid`).toEqual([]);
  // The quiet stretch only runs on after the last layer when a PRINT_END closes it.
  expect(report.endQuiet, where).toBe(quietLayers[quietLayers.length - 1] && /^PRINT_END/m.test(latin1(source)));

  // Progress lines count up to 100 and the estimate comment states the predicted time.
  const text = latin1(result.output);
  let last = -1;
  for (const m of text.matchAll(/^M73 P(\d+)/gm)) {
    const p = Number(m[1]);
    expect(p, `${where}: M73 progress goes backwards`).toBeGreaterThanOrEqual(last);
    last = p;
  }
  if (text.includes('; estimated printing time (normal mode) = ')) {
    expect(text, where).toMatch(new RegExp(`^; estimated printing time \\(normal mode\\) = ${dhms(report.after.time)}\\r?$`, 'm'));
  }
}
