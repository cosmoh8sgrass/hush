import { describe, expect, it } from 'vitest';
import { analyzeAB, compareKnocks, KnockCounter, gaussianFrom, makeTestPlan, seededRandom, type Impulse, type LevelTrace } from '../src/index.js';

const plan = makeTestPlan({ blocks: 11, minSeconds: 50, maxSeconds: 145, seed: 7 });

/** A recording with knocks at a rate per condition; blocks differ in what they print, so each has its own rate around it. */
function recording(rates: { normal: number; quiet: number }, peakDb: { normal: number; quiet: number }, seed: number): LevelTrace {
  const random = seededRandom(seed);
  const g = gaussianFrom(random);
  const levels = new Float32Array(Math.ceil(plan.totalSeconds + 5) * 8).fill(-60);
  const impulses: Impulse[] = [];
  for (const s of plan.segments) {
    const condition = s.quiet ? 'quiet' : 'normal';
    const around = s.quiet ? -48 : -40;
    levels.fill(around, s.start * 8, s.end * 8);
    const rate = rates[condition] * Math.exp(0.4 * g() - 0.08);
    const wait = (): number => (-Math.log(1 - random()) * 60) / rate;
    for (let t = s.start + wait(); t < s.end; t += wait()) impulses.push({ timeSeconds: t, peakDb: peakDb[condition], riseDb: peakDb[condition] - around });
  }
  return { frameSeconds: 0.125, levels, impulses, sync: [{ planSeconds: 0, recordingSeconds: 0 }], agcActive: false };
}

const compare = (trace: LevelTrace) => compareKnocks(trace, analyzeAB(trace, plan))!;

describe('compareKnocks', () => {
  it('gives an interval that holds the true change in 95 of 100 tests, and says "fewer" for nothing in few', () => {
    const RUNS = 150;
    let holds = 0;
    let fewer = 0;
    for (let seed = 1; seed <= RUNS; seed++) {
      const changed = compare(recording({ normal: 8, quiet: 3 }, { normal: -30, quiet: -30 }, seed)).difference!;
      if (changed.ci95[0] <= -5 && changed.ci95[1] >= -5) holds++;
      if (compare(recording({ normal: 5, quiet: 5 }, { normal: -30, quiet: -30 }, 1000 + seed)).difference!.ci95[1] < 0) fewer++;
    }
    expect(holds / RUNS).toBeGreaterThan(0.91);
    expect(fewer / RUNS).toBeLessThan(0.05);
  });

  it('does not call softer knocks more knocks only because it got quieter around them', () => {
    // At -38 dBFS a knock is 2 dB above normal printing, which hides it, and 10 dB above quiet printing.
    const { normal, quiet, difference, loudDifference } = compare(recording({ normal: 0.01, quiet: 6 }, { normal: -30, quiet: -38 }, 4));
    expect(quiet.perMinute).toBeGreaterThan(4);
    expect(difference!.perMinute).toBeGreaterThan(4);
    expect(quiet.loudPerMinute).toBe(0);
    expect(normal.loudPerMinute).toBeLessThan(0.5);
    expect(loudDifference!.perMinute).toBeLessThanOrEqual(0);
    expect(quiet.typicalPeakDb).toBe(-38);
  });

  it('has nothing to say without fast frames', () => {
    const trace = recording({ normal: 5, quiet: 5 }, { normal: -30, quiet: -30 }, 1);
    const slow: LevelTrace = { ...trace, frameSeconds: 1, levels: trace.levels.filter((_, i) => i % 8 === 0), impulses: undefined };
    expect(compareKnocks(slow, analyzeAB(slow, plan))).toBeNull();
  });
});

describe('KnockCounter', () => {
  it('counts the knocks of the last minute and forgets older ones', () => {
    const counter = new KnockCounter(0.125);
    const listen = (seconds: number, knockEvery: number): void => {
      for (let i = 0; i < seconds * 8; i++) counter.push(knockEvery > 0 && i % (knockEvery * 8) === knockEvery * 4 ? -30 : -50);
    };
    listen(30, 10);
    expect(counter.count()).toBe(3);
    listen(30, 10);
    expect(counter.count()).toBe(6);
    listen(50, 0);
    expect(counter.count()).toBe(1);
    listen(10, 0);
    expect(counter.count()).toBe(0);
  });
});
