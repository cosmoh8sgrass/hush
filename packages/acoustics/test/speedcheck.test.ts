import { describe, expect, it } from 'vitest';
import { readSpeedCheck } from '../src/speedcheck.js';
import { contrastSpeedChecks } from '../src/speedcontrast.js';
import type { LevelTrace, PlanSegment, PlanTimeline } from '../src/types.js';
import { leq } from '../src/levels.js';

const SPEEDS = [60, 80, 100, 120, 140, 160, 180, 200, 230, 260, 300, 350, 400, 500];
const ACCELS = [10000, 5000, 2500, 1200];
/** How long each step lasts in the file `speedCheckFile` in @u1-hush/core makes, seconds: whole squares, so all differ. */
const SPEED_SECONDS = [8.02, 6.03, 4.84, 4.04, 3.48, 6.12, 5.47, 4.95, 4.35, 5.83, 5.14, 4.52, 5.42, 4.62];
const ACCEL_SECONDS = [4.42, 4.65, 5.09, 4.04];
const DT = 0.125;

const plan: PlanTimeline = (() => {
  const segments: PlanSegment[] = [];
  let at = 0;
  const add = (level: string, seconds: number): void => {
    segments.push({ level, quiet: level === 'still', start: at, end: (at += seconds) });
  };
  add('still', 4);
  const speeds = SPEEDS.map((v, i) => [`speed-${v}`, SPEED_SECONDS[i]!] as const);
  const accels = ACCELS.map((a, i) => [`accel-${a}`, ACCEL_SECONDS[i]!] as const);
  for (const [step, seconds] of [...speeds, ...[...speeds].reverse(), ...accels, ...[...accels].reverse()]) {
    add(step, seconds);
    add('still', 1.5);
  }
  return { totalSeconds: at, segments };
})();

function random(seed: number): () => number {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
}
const normal = (next: () => number): number => Math.sqrt(-2 * Math.log(next() + 1e-12)) * Math.cos(2 * Math.PI * next());
const plus = (a: number, b: number): number => 10 * Math.log10(10 ** (a / 10) + 10 ** (b / 10));

/** A printer that rings at 140 mm/s, on its own: what the head adds to the standing printer, dBFS(A). */
const own = (level: string): number => {
  const [kind, value] = [level.split('-')[0], Number(level.split('-')[1])];
  if (kind === 'accel') return -45 + 8 * Math.log10(value / 10000);
  return -40 + 30 * Math.log10(value / 500) + (value === 140 ? 9 : 0);
};
const STILL = -62;

interface Scene {
  offset?: number;
  seconds?: number;
  noise?: number;
  seed?: number;
  /** Something else that sounds, from second to second, dBFS(A). */
  other?: { from: number; to: number; db: number };
  /** The printer standing still, dBFS(A). */
  still?: number;
  /** What a mat under the printer takes off a step, dB. */
  takes?: (level: string) => number;
}

function record({ offset = 47.3, seconds = 330, noise = 1, seed = 1, other, still = STILL, takes = () => 0 }: Scene = {}): LevelTrace {
  const next = random(seed);
  const levels = new Float32Array(Math.round(seconds / DT));
  let wander = 0;
  for (let i = 0; i < levels.length; i++) {
    const t = i * DT;
    const at = plan.segments.find((s) => t - offset >= s.start && t - offset < s.end);
    let db = still;
    if (at && !at.quiet) db = plus(db, own(at.level) - takes(at.level));
    // Homing and picking up the toolhead, before the first pause.
    if (t > offset - 14 && t < offset - 1) db = plus(db, -42);
    if (other && t >= other.from && t < other.to) db = plus(db, other.db);
    wander = 0.8 * wander + 0.6 * normal(next);
    levels[i] = db + noise * wander;
  }
  return { frameSeconds: DT, levels };
}

describe('the speed check', () => {
  it('is found in the recording without a tap, and says how loud each speed was', () => {
    const result = readSpeedCheck(record(), plan)!;
    expect(result.offsetSeconds).toBeCloseTo(47.3, 0);
    expect(result.speeds.map((s) => s.value)).toEqual(SPEEDS);
    for (const { value, db, unsure } of result.speeds) {
      // The noise wanders by 1 dB and is about 7 independent readings in a step, so a mean of two steps scatters by 0.27 dB.
      expect(Math.abs(db - plus(STILL, own(`speed-${value}`))), `${value} mm/s`).toBeLessThan(1);
      expect(unsure).toBe(false);
    }
    expect(result.accels.map((s) => s.value)).toEqual(ACCELS);
    expect(result.stillDb).toBeCloseTo(STILL, 0);
    // 140 mm/s rings, and the next speed up is quieter.
    expect(result.loud).toMatchObject([{ speed: 140, fasterQuieter: 160 }]);
    // 30 dB for ten times the speed: 10 dB less at 232 mm/s, so 230 is the fastest one checked.
    expect(result.pick).toMatchObject({ speed: 230, half: true });
  });

  it('takes the quieter run of a step when somebody talked in the other one, and says so', () => {
    const segment = plan.segments.find((s) => s.level === 'speed-300')!;
    const result = readSpeedCheck(record({ other: { from: 47.3 + segment.start, to: 47.3 + segment.end, db: -30 } }), plan)!;
    const spoken = result.speeds.find((s) => s.value === 300)!;
    expect(spoken.unsure).toBe(true);
    expect(Math.abs(spoken.db - plus(STILL, own('speed-300')))).toBeLessThan(0.8);
    expect(result.loud.map((l) => l.speed)).toEqual([140]);
  });

  it('is not found in a room without it, in ordinary printing, or when it is not over yet', () => {
    const fits: number[] = [];
    for (let seed = 1; seed <= 40; seed++) {
      const next = random(seed * 7919);
      // Printing: a level that jumps every one to eight seconds, over a range as wide as the check's.
      const levels = new Float32Array(600 / DT);
      let until = 0;
      let db = STILL;
      for (let i = 0; i < levels.length; i++) {
        if (i * DT >= until) {
          until = i * DT + 1 + 7 * next();
          db = -62 + 24 * next();
        }
        levels[i] = db + normal(next);
      }
      const result = readSpeedCheck({ frameSeconds: DT, levels }, plan);
      if (result) fits.push(result.fit);
    }
    expect(fits).toEqual([]);
    expect(readSpeedCheck(record({ offset: 9999, noise: 2 }), plan)).toBeNull();
    // One step too early, the pattern fits almost as well.
    const whole = record();
    for (let end = plan.totalSeconds; end < 47.3 + plan.totalSeconds + 9; end += 2) {
      expect(readSpeedCheck({ ...whole, levels: whole.levels.subarray(0, Math.round(end / DT)) }, plan), `${end} s`).toBeNull();
    }
  });

  it('says which speeds it missed when the phone did not listen for a while', () => {
    const holed = record();
    // Both runs of the fastest speed, which lie next to each other in the middle.
    const [from, to] = [plan.segments.find((s) => s.level === 'speed-500')!.start, plan.segments.filter((s) => s.level === 'speed-500').at(-1)!.end];
    holed.levels.fill(NaN, Math.round((47.3 + from) / DT), Math.round((47.3 + to) / DT));
    const result = readSpeedCheck(holed, plan)!;
    expect(result.missed).toEqual({ speeds: [500], accels: [] });
    expect(result.speeds.at(-1)!.value).toBe(400);
    expect(readSpeedCheck(record(), plan)!.missed).toEqual({ speeds: [], accels: [] });
  });

  it('has nothing to advise where the room is louder than the printer', () => {
    const loudRoom = record();
    loudRoom.levels.forEach((v, i, all) => (all[i] = plus(v, -41)));
    const result = readSpeedCheck(loudRoom, plan);
    expect(result === null || result.pick === null || !result.pick.half).toBe(true);
  });

  it('compares the energy of the two runs, not their decibels', () => {
    const { speeds } = readSpeedCheck(record({ noise: 0 }), plan)!;
    expect(speeds.at(-1)!.db).toBeCloseTo(leq([plus(STILL, own('speed-500'))]), 1);
  });
});

describe('two speed checks held against each other', () => {
  const check = (scene: Scene) => readSpeedCheck(record(scene), plan)!;

  it('says how much quieter a mat made the printer', () => {
    const change = contrastSpeedChecks(check({ seed: 3 }), check({ seed: 4, offset: 60.1, takes: () => 5 }))!;
    expect(change.db).toBeCloseTo(-5, 0);
    expect(change.ci95[0]).toBeLessThan(-5);
    expect(change.ci95[1]).toBeGreaterThan(-5);
    expect(change.ci95[1] - change.ci95[0]).toBeLessThan(1.5);
  });

  it('finds the one speed that changed', () => {
    const change = contrastSpeedChecks(check({ seed: 5 }), check({ seed: 6, takes: (level) => (level === 'speed-140' ? 9 : 0) }))!;
    expect([...change.speeds, ...change.accels].filter(({ clear }) => clear).map(({ value }) => value)).toEqual([140]);
    expect(Math.abs(change.db)).toBeLessThan(1);
  });

  it('is not fooled by a fan that runs in one of them', () => {
    // 10 dB more from the standing printer, nothing else.
    const change = contrastSpeedChecks(check({ seed: 7, noise: 0.3 }), check({ seed: 8, noise: 0.3, still: STILL + 10 }))!;
    expect(change.stillDb).toBeCloseTo(10, 0);
    expect(Math.abs(change.db)).toBeLessThan(0.4);
  });

  it('holds what it promises: 95 of 100 times the true change is within its bounds', () => {
    let held = 0;
    let falseAlarms = 0;
    let falseSteps = 0;
    const times = 120;
    for (let i = 0; i < times; i++) {
      const [before, after] = [check({ seed: 100 + i }), check({ seed: 900 + i, takes: () => 3 })];
      const real = contrastSpeedChecks(before, after)!;
      if (real.ci95[0] <= -3 && real.ci95[1] >= -3) held++;
      const same = contrastSpeedChecks(before, check({ seed: 2000 + i }))!;
      if (same.ci95[0] > 0 || same.ci95[1] < 0) falseAlarms++;
      if ([...same.speeds, ...same.accels].some(({ clear }) => clear)) falseSteps++;
    }
    expect(held / times).toBeGreaterThan(0.9);
    expect(falseAlarms / times).toBeLessThan(0.1);
    expect(falseSteps / times).toBeLessThan(0.1);
  });

  it('says nothing where the printer was hardly heard', () => {
    const covered = check({ seed: 9 });
    const quiet = { ...covered, speeds: covered.speeds.map((s) => ({ ...s, db: covered.stillDb + 1 })) };
    expect(contrastSpeedChecks(covered, quiet)).toBeNull();
  });
});
