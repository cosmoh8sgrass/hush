import { describe, expect, it } from 'vitest';
import { compareTwoRecordings, gaussianFrom, seededRandom, summarise, type LevelTrace } from '../src/index.js';

/** A steady printer at `db` with slow wander, in one-second frames. */
function steady(db: number, seconds: number, seed: number, extra: Partial<LevelTrace> & { sampleRate?: number } = {}): LevelTrace {
  const g = gaussianFrom(seededRandom(seed));
  const levels = new Float32Array(seconds);
  let wander = 0;
  for (let i = 0; i < seconds; i++) {
    wander = 0.95 * wander + 0.3 * g();
    levels[i] = db + wander + 0.5 * g();
  }
  return { frameSeconds: 1, levels, ...extra };
}

describe('compareTwoRecordings', () => {
  it('measures the difference between two recordings and gives an interval that holds it', () => {
    const r = compareTwoRecordings(steady(-40, 600, 1), steady(-45, 600, 2), { backgroundDb: -65 });
    expect(r.status).toBe('ok');
    expect(r.difference!.meanDb).toBeCloseTo(5, 0);
    expect(r.difference!.ci95[0]).toBeLessThan(5);
    expect(r.difference!.ci95[1]).toBeGreaterThan(5);
    expect(r.difference!.chunksNormal).toBe(20);
    expect(r.difference!.chunksQuiet).toBe(20);
    expect(r.percentileDifference!.l50Db).toBeCloseTo(5, 0);
    expect(r.confidence).toBe('high');
    expect(r.flags).toMatchObject({ aboveBackground: true, clipping: false, quietLouder: false });
    const s = summarise(r);
    expect(s.verdictLevel).toBe('good');
    expect(s.headline).toMatch(/^The quiet recording was [45]\.\d dB\(A\) lower \(95 % interval \d\.\d to \d\.\d\)$/);
    expect(s.lines.some((l) => l.includes('does not cover anything that changed between the two recordings'))).toBe(true);
  });

  it('is never fully trusted without a background level, because the room may have changed in between', () => {
    const r = compareTwoRecordings(steady(-40, 600, 1), steady(-45, 600, 2));
    expect(r.status).toBe('ok');
    expect(r.confidence).toBe('low');
    expect(r.reasons).toEqual(['background-unknown']);
    expect(r.flags.aboveBackground).toBe('unknown');
    expect(summarise(r).verdictLevel).toBe('weak');
  });

  it('distrusts a quiet recording that is close to the background', () => {
    const close = compareTwoRecordings(steady(-40, 600, 1), steady(-45, 600, 2), { backgroundDb: -51 });
    expect(close.reasons).toEqual(['background-close']);
    const inside = compareTwoRecordings(steady(-40, 600, 1), steady(-45, 600, 2), { backgroundDb: -46.5 });
    expect(inside.reasons).toEqual(['near-background']);
    expect(inside.flags.aboveBackground).toBe(false);
  });

  it('does not report a difference between two recordings of the same thing', () => {
    let included = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const r = compareTwoRecordings(steady(-42, 600, seed), steady(-42, 600, 100 + seed), { backgroundDb: -70 });
      expect(r.confidence).toBe('low');
      if (r.reasons.includes('interval-includes-zero')) included++;
      else expect(r.reasons.includes('below-audible') || r.reasons.includes('quiet-louder')).toBe(true);
    }
    // A 95 % interval should hold zero in about 19 of 20 such pairs.
    expect(included).toBeGreaterThanOrEqual(16);
  });

  it('says so when the recording labelled quiet was the louder one', () => {
    const r = compareTwoRecordings(steady(-45, 600, 1), steady(-41, 600, 2), { backgroundDb: -70 });
    expect(r.flags.quietLouder).toBe(true);
    expect(r.reasons).toContain('quiet-louder');
    expect(r.confidence).toBe('low');
    expect(summarise(r).headline).toMatch(/^The quiet recording was [34]\.\d dB\(A\) louder/);
  });

  it('leaves a loud burst out of the level', () => {
    const quiet = steady(-45, 600, 2);
    quiet.levels.fill(-20, 300, 320);
    const r = compareTwoRecordings(steady(-40, 600, 1), quiet, { backgroundDb: -70 });
    expect(r.difference!.meanDb).toBeCloseTo(5, 0);
    expect(r.quiet!.discardedSeconds).toBeGreaterThanOrEqual(20);
    // Without the rule those 20 s at −20 dBFS(A) would make the quiet recording the louder one.
    const raw = compareTwoRecordings(steady(-40, 600, 1), quiet, { backgroundDb: -70, outlierDb: 1000 });
    expect(raw.difference!.meanDb).toBeLessThan(0);
  });

  it('refuses recordings under a minute', () => {
    const r = compareTwoRecordings(steady(-40, 50, 1), steady(-45, 600, 2));
    expect(r.status).toBe('too-short');
    expect(r.difference).toBeNull();
    const s = summarise(r);
    expect(s.verdictLevel).toBe('invalid');
    expect(s.headline).toBe('The recordings are too short to compare');
  });

  it('flags recordings made with different settings, gain control and clipping', () => {
    const differs = compareTwoRecordings(steady(-40, 600, 1, { sampleRate: 48000, agcActive: false }), steady(-45, 600, 2, { sampleRate: 44100, agcActive: false }), { backgroundDb: -70 });
    expect(differs.flags.sameSetup).toBe(false);
    expect(differs.reasons).toEqual(['setup-differs']);

    const same = compareTwoRecordings(steady(-40, 600, 1, { sampleRate: 48000, agcActive: false }), steady(-45, 600, 2, { sampleRate: 48000, agcActive: false }), { backgroundDb: -70 });
    expect(same.flags.sameSetup).toBe(true);
    expect(same.confidence).toBe('high');

    const agc = compareTwoRecordings(steady(-40, 600, 1, { agcActive: true }), steady(-45, 600, 2, { agcActive: true }), { backgroundDb: -70 });
    expect(agc.reasons).toEqual(['agc-on']);

    const clipped = compareTwoRecordings(steady(-40, 600, 1, { clippedSeconds: Array.from({ length: 30 }, (_, i) => 100 + i) }), steady(-45, 600, 2), { backgroundDb: -70 });
    expect(clipped.flags.clipping).toBe(true);
    expect(clipped.reasons).toEqual(['clipping']);
  });
});
