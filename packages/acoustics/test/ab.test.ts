import { describe, expect, it } from 'vitest';
import {
  THIRD_OCTAVE_CENTRES_HZ,
  abOptionsForPlan,
  analyzeAB,
  judge,
  makeTestPlan,
  mean,
  planAmbiguity,
  planBlocks,
  standardDeviation,
  summarise,
  syntheticTrace,
  type LevelTrace,
  type PlanTimeline,
  type SyntheticTraceOptions,
} from '../src/index.js';

/** 22 blocks of 90 to 240 s, about an hour of printing. */
const plan = makeTestPlan({ blocks: 22, seed: 7 });
const blocks = planBlocks(plan);
const OFFSET = 37;
const STRETCH = 1.06;

function trace(overrides: Partial<SyntheticTraceOptions> = {}): LevelTrace {
  return syntheticTrace({ plan, offsetSeconds: OFFSET, stretch: STRETCH, normalDb: -40, quietDb: -46, noiseDb: 1, ...overrides });
}

/** Recording time of a point `fraction` of the way through plan block `index`. */
function timeInBlock(index: number, fraction: number): number {
  const b = blocks[index]!;
  return OFFSET + STRETCH * (b.start + fraction * (b.end - b.start));
}

describe('analyzeAB on a clean trace', () => {
  const result = analyzeAB(trace(), plan);

  it('recovers a 6 dB difference under an offset of +37 s and a stretch of 1.06', () => {
    expect(result.status).toBe('ok');
    expect(result.difference).not.toBeNull();
    expect(Math.abs(result.difference!.meanDb - 6)).toBeLessThan(0.5);
    expect(result.difference!.ci95[0]).toBeLessThan(6.1);
    expect(result.difference!.ci95[1]).toBeGreaterThan(5.9);
  });

  it('finds the offset and the stretch themselves', () => {
    expect(Math.abs(result.alignment!.offsetSeconds - OFFSET)).toBeLessThan(3);
    expect(Math.abs(result.alignment!.stretch - STRETCH)).toBeLessThan(0.003);
    expect(result.alignment!.coverage).toBe(1);
  });

  it('counts block pairs honestly: 21 neighbouring pairs, 11 independent ones', () => {
    const d = result.difference!;
    expect(d.adjacentPairs).toBe(21);
    expect(d.n).toBe(11);
    expect(result.pairDifferencesDb.length).toBe(21);
    expect(d.meanDb).toBeCloseTo(mean(result.pairDifferencesDb), 9);
    // The standard error divides by the independent count, not by the 21 overlapping pairs.
    expect(d.standardErrorDb).toBeCloseTo(standardDeviation(result.pairDifferencesDb) / Math.sqrt(11), 9);
    // Student's t for 10 degrees of freedom, 97.5 %: 2.228.
    expect((d.ci95[1] - d.ci95[0]) / 2 / d.standardErrorDb).toBeCloseTo(2.228, 2);
  });

  it('reports the levels of both conditions and their percentiles', () => {
    expect(result.normal!.leqDb).toBeCloseTo(-40, 0);
    expect(result.quiet!.leqDb).toBeCloseTo(-46, 0);
    expect(result.normal!.blocks).toBe(11);
    expect(result.quiet!.blocks).toBe(11);
    expect(result.percentileDifference!.l50Db).toBeCloseTo(6, 0);
    expect(result.percentileDifference!.l10Db).toBeCloseTo(6, 0);
    expect(result.percentileDifference!.l90Db).toBeCloseTo(6, 0);
    expect(result.normal!.l10Db).toBeGreaterThan(result.normal!.l90Db);
  });

  it('sets the plain-language flags and gives it high confidence', () => {
    expect(result.flags).toMatchObject({
      aligned: true,
      enoughBlocks: true,
      aboveBackground: true,
      clipping: false,
      orderConfirmed: true,
      agcSuspected: false,
      quietLouder: false,
    });
    expect(result.confidence).toBe('high');
    expect(result.reasons).toEqual([]);
  });

  it('takes the background from the recording before and after the print when none is given', () => {
    expect(result.background!.source).toBe('recording-edges');
    // The generator puts the room 15 dB below the quiet blocks.
    expect(result.background!.db).toBeCloseTo(-61, -0.5);
    expect(result.background!.quietExcessDb).toBeGreaterThan(10);
    expect(result.background!.corrected!.differenceDb).toBeGreaterThan(result.pooledDifferenceDb!);
  });

  it('lists every block with its place in the recording', () => {
    expect(result.blocks.length).toBe(22);
    expect(result.blocks.every((b) => b.used)).toBe(true);
    expect(result.blocks[3]!.startSeconds).toBeCloseTo(OFFSET + STRETCH * blocks[3]!.start, -0.5);
    expect(result.blocks[0]!.quiet).toBe(false);
    expect(result.blocks[1]!.leqDb).toBeCloseTo(-46, 0);
  });

  it('works the same on 125 ms frames, the format the meter records', () => {
    const fast = analyzeAB(trace({ frameSeconds: 0.125 }), plan);
    expect(fast.status).toBe('ok');
    expect(fast.confidence).toBe('high');
    expect(Math.abs(fast.difference!.meanDb - 6)).toBeLessThan(0.5);
    expect(Math.abs(fast.alignment!.offsetSeconds - OFFSET)).toBeLessThan(3);
    // Independent noise in every fast frame is not a thump.
    expect(fast.normal!.impulses).not.toBeNull();
  });

  it('recovers other differences, offsets and stretches too', () => {
    const cases = [
      { differenceDb: 3, offsetSeconds: 200, stretch: 0.93 },
      { differenceDb: 10, offsetSeconds: 5, stretch: 1.13 },
      { differenceDb: 4.5, offsetSeconds: -150, stretch: 1.0 },
    ];
    for (const c of cases) {
      const r = analyzeAB(trace({ quietDb: -40 - c.differenceDb, offsetSeconds: c.offsetSeconds, stretch: c.stretch }), plan);
      expect(r.status, JSON.stringify(c)).toBe('ok');
      expect(Math.abs(r.difference!.meanDb - c.differenceDb), JSON.stringify(c)).toBeLessThan(0.3);
      expect(Math.abs(r.alignment!.offsetSeconds - c.offsetSeconds), JSON.stringify(c)).toBeLessThan(4);
      expect(Math.abs(r.alignment!.stretch - c.stretch), JSON.stringify(c)).toBeLessThan(0.004);
    }
  });
});

describe('analyzeAB refuses to report what it cannot measure', () => {
  it('rejects a trace with no difference between the conditions', () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const r = analyzeAB(trace({ quietDb: -40, seed }), plan);
      expect(r.status, `seed ${seed}`).toBe('not-aligned');
      expect(r.difference).toBeNull();
      expect(r.confidence).toBe('none');
      expect(r.flags.aligned).toBe(false);
      expect(r.alignment!.search!.ratio).toBeLessThan(2);
      const s = summarise(r);
      expect(s.verdictLevel).toBe('invalid');
      expect(s.headline).toBe('No measurable difference between normal and quiet blocks');
    }
  });

  it('rejects a trace with no difference even when the noise is correlated, blocks differ and the room drifts', () => {
    for (const seed of [11, 12, 13, 14, 15, 16]) {
      const r = analyzeAB(trace({ quietDb: -40, seed, noiseDb: 2, noiseCorrelationSeconds: 5, blockSigmaDb: 1, driftDbPerHour: 3 }), plan);
      expect(r.status, `seed ${seed}`).toBe('not-aligned');
    }
  });

  it('rejects a trace too short for the plan', () => {
    const r = analyzeAB(trace({ durationSeconds: 240 }), plan);
    expect(r.status).toBe('too-short');
    expect(r.difference).toBeNull();
    expect(r.reasons).toEqual(['too-short']);
    const s = summarise(r);
    expect(s.verdictLevel).toBe('invalid');
    expect(s.headline).toBe('The recording is too short for this plan');
  });

  it('rejects an empty trace and a trace that is all gaps without throwing', () => {
    expect(analyzeAB({ frameSeconds: 1, levels: new Float32Array(0) }, plan).status).toBe('too-short');
    expect(analyzeAB({ frameSeconds: 1, levels: new Float32Array(4000).fill(NaN) }, plan).status).toBe('too-short');
  });

  it('rejects a plan with too few blocks to form pairs', () => {
    const tiny: PlanTimeline = { totalSeconds: 300, segments: [{ quiet: false, level: 'normal', start: 0, end: 150 }, { quiet: true, level: 'night', start: 150, end: 300 }] };
    const r = analyzeAB(syntheticTrace({ plan: tiny, offsetSeconds: 20, stretch: 1, normalDb: -40, quietDb: -46, noiseDb: 1 }), tiny);
    expect(r.status).toBe('too-short');
  });

  it('reports low confidence when the difference is 1 dB under 2 dB of frame noise', () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const r = analyzeAB(trace({ quietDb: -41, noiseDb: 2, seed }), plan);
      expect(r.confidence, `seed ${seed}`).not.toBe('high');
      const s = summarise(r);
      expect(s.verdictLevel, `seed ${seed}`).not.toBe('good');
      if (r.status === 'ok') {
        // When it does report, the figure is still near the truth and the reason for doubt is stated.
        expect(Math.abs(r.difference!.meanDb - 1)).toBeLessThan(0.5);
        expect(r.reasons.some((x) => x === 'below-audible' || x === 'marginal-fit' || x === 'interval-includes-zero')).toBe(true);
      } else {
        expect(r.status).toBe('not-aligned');
      }
    }
  });

  it('marks a result from only a few blocks as not having enough', () => {
    const short = makeTestPlan({ blocks: 6, seed: 3 });
    const r = analyzeAB(syntheticTrace({ plan: short, offsetSeconds: 30, stretch: 1.02, normalDb: -40, quietDb: -48, noiseDb: 1 }), short);
    expect(r.status).toBe('ok');
    expect(r.difference!.n).toBe(3);
    expect(r.flags.enoughBlocks).toBe(false);
    expect(r.reasons).toContain('few-blocks');
    expect(r.confidence).toBe('low');
  });
});

describe('analyzeAB and noise that is not the printer', () => {
  /** 20 s at −20 dBFS(A), 26 dB above the quiet block it lands in. */
  const burst = { atSeconds: timeInBlock(5, 0.4), seconds: 20, db: -20 };

  it('survives a loud 20 s burst', () => {
    expect(blocks[5]!.quiet).toBe(true);
    const r = analyzeAB(trace({ burst }), plan);
    expect(r.status).toBe('ok');
    expect(Math.abs(r.difference!.meanDb - 6)).toBeLessThan(0.5);
    expect(r.confidence).toBe('high');
    expect(r.quiet!.discardedSeconds).toBeGreaterThanOrEqual(20);
    expect(r.quiet!.discardedSeconds).toBeLessThanOrEqual(24);
    expect(r.normal!.discardedSeconds).toBe(0);
  });

  it('would be thrown off by that burst without the outlier rule', () => {
    const r = analyzeAB(trace({ burst }), plan, { outlierDb: 1000 });
    // The burst raises one quiet block by about 17 dB, which is in two of the 21 pairs.
    expect(r.status === 'ok' ? Math.abs(r.difference!.meanDb - 6) : Infinity).toBeGreaterThan(1);
  });

  it('keeps moderate fluctuations in: nothing is discarded from an ordinary trace', () => {
    const r = analyzeAB(trace({ noiseDb: 2 }), plan);
    expect(r.outliers.discardedSeconds).toBe(0);
    expect(r.outliers.thresholdDb).toBeGreaterThanOrEqual(10);
  });

  it('cancels a steady drift of the whole level', () => {
    // 20 dB per hour is 0.9 dB between the middles of neighbouring blocks; pairing every block with both
    // neighbours cancels it, pairing each block once would not.
    const r = analyzeAB(trace({ driftDbPerHour: 20 }), plan);
    expect(r.status).toBe('ok');
    expect(Math.abs(r.difference!.meanDb - 6)).toBeLessThan(0.15);
  });

  it('carries on across a stretch with no audio', () => {
    const t = trace();
    t.levels.fill(NaN, 1500, 1620);
    const r = analyzeAB(t, plan);
    expect(r.status).toBe('ok');
    expect(Math.abs(r.difference!.meanDb - 6)).toBeLessThan(0.5);
    expect(Math.abs(r.alignment!.offsetSeconds - OFFSET)).toBeLessThan(3);
  });

  it('flags quiet blocks that sit in the background noise', () => {
    const near = analyzeAB(trace(), plan, { backgroundDb: -47.5 });
    expect(near.flags.aboveBackground).toBe(false);
    expect(near.reasons).toContain('near-background');
    expect(near.confidence).toBe('low');
    expect(near.background!.corrected).toBeNull();

    const clear = analyzeAB(trace(), plan, { backgroundDb: -56 });
    expect(clear.flags.aboveBackground).toBe(true);
    expect(clear.background!.source).toBe('given');
    expect(clear.background!.quietExcessDb).toBeCloseTo(10, 0);
    // Removing a background 10 dB under the quiet blocks widens a 6 dB difference by about 0.35 dB.
    expect(clear.background!.corrected!.differenceDb - clear.pooledDifferenceDb!).toBeCloseTo(0.35, 1);
  });

  it('flags clipping when it touches more than 1 % of the analysed seconds', () => {
    const t = trace();
    const a = Math.round(timeInBlock(2, 0.2));
    t.clippedSeconds = Array.from({ length: 80 }, (_, i) => a + i);
    const r = analyzeAB(t, plan);
    expect(r.flags.clipping).toBe(true);
    expect(r.reasons).toContain('clipping');
    expect(r.confidence).toBe('low');

    const few = trace();
    few.clippedSeconds = [a, a + 1];
    expect(analyzeAB(few, plan).flags.clipping).toBe(false);
  });
});

describe('analyzeAB and direction', () => {
  it('says so when the quiet blocks were the louder ones', () => {
    const r = analyzeAB(trace({ quietDb: -37 }), plan);
    expect(r.status).toBe('ok');
    expect(r.flags.quietLouder).toBe(true);
    expect(r.difference!.meanDb).toBeCloseTo(-3, 0);
    expect(Math.abs(r.alignment!.offsetSeconds - OFFSET)).toBeLessThan(3);
    expect(r.reasons).toContain('quiet-louder');
    const s = summarise(r);
    expect(s.verdictLevel).toBe('weak');
    expect(s.headline).toMatch(/^Quiet blocks were 3\.\d dB\(A\) louder \(95 % interval \d\.\d to \d\.\d, 11 block pairs\)$/);
  });

  it('cannot confirm which blocks were quiet when the plan is evenly spaced, and says that instead of guessing silently', () => {
    const regular: PlanTimeline = {
      totalSeconds: 20 * 120,
      segments: Array.from({ length: 20 }, (_, i) => ({ quiet: i % 2 === 1, level: i % 2 === 1 ? 'night' : 'normal', start: i * 120, end: (i + 1) * 120 })),
    };
    expect(planAmbiguity(regular).regular).toBe(true);
    const r = analyzeAB(syntheticTrace({ plan: regular, offsetSeconds: 37, stretch: 1.06, normalDb: -40, quietDb: -46, noiseDb: 1 }), regular);
    expect(r.status).toBe('ok');
    expect(r.flags.orderConfirmed).toBe(false);
    expect(r.reasons).toContain('order-unconfirmed');
    expect(r.confidence).toBe('low');
    expect(Math.abs(Math.abs(r.difference!.meanDb) - 6)).toBeLessThan(0.5);
    const s = summarise(r);
    expect(s.verdictLevel).toBe('weak');
    expect(s.headline).toMatch(/^Levels alternated by 6\.\d dB\(A\) in step with the plan/);
    expect(s.headline).toContain('could not be confirmed');
  });

  it('rates the built-in test plan as uneven enough and an evenly spaced one as not', () => {
    expect(planAmbiguity(plan).regular).toBe(false);
    expect(planAmbiguity(plan).swapRisk).toBeGreaterThan(-0.6);
    expect(planAmbiguity(makeTestPlan({ blocks: 22, minSeconds: 110, maxSeconds: 130 })).regular).toBe(true);
  });
});

describe('analyzeAB and automatic gain control', () => {
  it('suspects gain control when levels creep back together inside blocks', () => {
    const r = analyzeAB(trace({ agc: { targetDb: -43, timeConstantSeconds: 80 } }), plan);
    expect(r.flags.agcSuspected).toBe(true);
    expect(r.reasons).toContain('agc-suspected');
    expect(r.confidence).not.toBe('high');
    // What it measures is less than the 6 dB that was there, which is why it must not be presented as solid.
    if (r.difference) expect(r.difference.meanDb).toBeLessThan(5.5);
  });

  it('does not suspect it on a clean trace or on one that merely drifts', () => {
    expect(analyzeAB(trace(), plan).flags.agcSuspected).toBe(false);
    expect(analyzeAB(trace({ driftDbPerHour: 6 }), plan).flags.agcSuspected).toBe(false);
  });

  it('lowers confidence when the browser said gain control was on', () => {
    const t = trace();
    t.agcActive = true;
    const r = analyzeAB(t, plan);
    expect(r.agcActive).toBe(true);
    expect(r.reasons).toEqual(['agc-on']);
    expect(r.confidence).toBe('low');
    expect(analyzeAB(trace(), plan, { agcActive: false }).agcActive).toBe(false);
  });
});

describe('analyzeAB extras: impulses, tones and spectra', () => {
  it('counts impulses per minute in each condition, leaving out the switches', () => {
    const t = trace({ frameSeconds: 0.125, noiseDb: 0.3 });
    let injected = 0;
    for (let j = 0; j < blocks.length; j += 2) {
      // One thump every 20 s, in normal blocks only, well inside the guard.
      for (let at = timeInBlock(j, 0) + 15; at < timeInBlock(j, 1) - 15; at += 20) {
        t.levels[Math.round(at / 0.125)] = -28;
        injected++;
      }
    }
    const r = analyzeAB(t, plan);
    expect(r.status).toBe('ok');
    expect(r.normal!.impulses!.count).toBe(injected);
    expect(r.normal!.impulses!.perMinute).toBeCloseTo(3, 0);
    // Every switch from quiet to normal is itself a jump of 6 dB; none of those may be counted.
    expect(r.quiet!.impulses!.count).toBe(0);
    // A one-frame thump 12 dB up lifts its second by under 2 dB, so the level estimate keeps it in.
    expect(r.normal!.discardedSeconds).toBe(0);
  });

  it('uses impulses supplied with the trace instead of detecting them', () => {
    const t = trace();
    t.impulses = [
      { timeSeconds: timeInBlock(0, 0.5), peakDb: -20, riseDb: 20 },
      { timeSeconds: timeInBlock(1, 0.5), peakDb: -30, riseDb: 16 },
      { timeSeconds: timeInBlock(1, 0.6), peakDb: -30, riseDb: 16 },
      // Inside the guard interval of a switch: not counted for either condition.
      { timeSeconds: timeInBlock(2, 0) + 2, peakDb: -30, riseDb: 16 },
    ];
    const r = analyzeAB(t, plan);
    expect(r.normal!.impulses!.count).toBe(1);
    expect(r.quiet!.impulses!.count).toBe(2);
  });

  it('gives no impulse figures for a trace of one-second frames', () => {
    const r = analyzeAB(trace(), plan);
    expect(r.normal!.impulses).toBeNull();
  });

  it('averages the spectra of both conditions and names the bands that dropped most', () => {
    const t = trace();
    const seconds = t.levels.length;
    const bandCount = THIRD_OCTAVE_CENTRES_HZ.length;
    const levels = new Float32Array(seconds * bandCount);
    const k1 = THIRD_OCTAVE_CENTRES_HZ.indexOf(1000);
    const k2 = THIRD_OCTAVE_CENTRES_HZ.indexOf(2000);
    const k63 = THIRD_OCTAVE_CENTRES_HZ.indexOf(63);
    const frequencyHz = new Float32Array(seconds).fill(NaN);
    const prominenceDb = new Float32Array(seconds).fill(NaN);
    let j = 0;
    for (let s = 0; s < seconds; s++) {
      const p = (s + 0.5 - OFFSET) / STRETCH;
      while (j < blocks.length && blocks[j]!.end <= p) j++;
      const quiet = blocks[j] ? blocks[j]!.quiet && p >= blocks[j]!.start : true;
      levels.fill(-60, s * bandCount, (s + 1) * bandCount);
      levels[s * bandCount + k1] = quiet ? -55 : -45;
      levels[s * bandCount + k2] = quiet ? -52 : -48;
      // A huge drop in a band far too weak to matter must not top the list.
      levels[s * bandCount + k63] = quiet ? -95 : -60;
      if (!quiet && s % 2 === 0) {
        frequencyHz[s] = 1180;
        prominenceDb[s] = 14;
      }
    }
    t.bands = { frameSeconds: 1, centresHz: [...THIRD_OCTAVE_CENTRES_HZ], levels };
    t.tones = { frameSeconds: 1, frequencyHz, prominenceDb };
    const r = analyzeAB(t, plan);
    expect(r.spectra).not.toBeNull();
    expect(r.spectra!.normalDb[k1]).toBeCloseTo(-45, 1);
    expect(r.spectra!.quietDb[k1]).toBeCloseTo(-55, 1);
    expect(r.spectra!.reductionDb[k1]).toBeCloseTo(10, 1);
    expect(r.spectra!.top[0]!.centreHz).toBe(1000);
    expect(r.spectra!.top[0]!.reductionDb).toBeCloseTo(10, 1);
    expect(r.spectra!.top[1]!.centreHz).toBe(2000);
    expect(r.spectra!.top.some((b) => b.centreHz === 63)).toBe(false);
    expect(r.normal!.tones!.fraction).toBeCloseTo(0.5, 1);
    expect(r.normal!.tones!.medianHz).toBeCloseTo(1180, 0);
    expect(r.quiet!.tones!.fraction).toBe(0);
    const s = summarise(r);
    expect(s.lines.some((l) => l.includes('10.0 dB at 1 kHz'))).toBe(true);
    expect(s.lines.some((l) => l.includes('whine') && l.includes('1.18 kHz'))).toBe(true);
  });
});

describe('abOptionsForPlan', () => {
  it('keeps the defaults for the block lengths of a real A/B print', () => {
    expect(abOptionsForPlan(plan)).toEqual({});
  });

  it('scales the guards to short blocks, which the defaults would throw away', () => {
    const quick = makeTestPlan({ blocks: 12, minSeconds: 8, maxSeconds: 22, seed: 5 });
    const t = syntheticTrace({ plan: quick, offsetSeconds: 6, stretch: 1.03, normalDb: -30, quietDb: -35, noiseDb: 0.5, frameSeconds: 0.125, seed: 2 });
    expect(analyzeAB(t, quick).status).not.toBe('ok');
    const r = analyzeAB(t, quick, abOptionsForPlan(quick));
    expect(r.status).toBe('ok');
    expect(r.difference!.n).toBe(6);
    expect(Math.abs(r.difference!.meanDb - 5)).toBeLessThan(0.3);
  });
});

describe("analyzeAB with the owner's marks", () => {
  // A 25-minute print: too short, and its layers too different in level, for the sound alone.
  const short = makeTestPlan({ blocks: 12, minSeconds: 50, maxSeconds: 135, leadSeconds: 420, seed: 5 });
  /** The print starts 60 s into the recording and heats for two minutes more than planned. */
  const HEATING_LATE = 120;
  const FIRST_LAYER_AT = 60 + 420 + HEATING_LATE;
  const heard = (differenceDb: number, seed: number, pace = 1): LevelTrace =>
    syntheticTrace({
      plan: short,
      offsetSeconds: FIRST_LAYER_AT - pace * 420,
      stretch: pace,
      normalDb: -40,
      quietDb: -40 - differenceDb,
      noiseDb: 2,
      noiseCorrelationSeconds: 8,
      blockSigmaDb: 1,
      seed,
    });
  const firstLayer = { planSeconds: 420, recordingSeconds: FIRST_LAYER_AT + 3 };
  const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);
  const shown = (t: LevelTrace): ReturnType<typeof judge> => judge(analyzeAB(t, short, abOptionsForPlan(short)), [t]);

  it('gives a figure for a print the sound alone cannot place, with an interval that holds the truth', () => {
    const without = SEEDS.filter((seed) => shown(heard(3, seed)).figure !== null).length;
    const figures = SEEDS.map((seed) => shown({ ...heard(3, seed), sync: [firstLayer] }).figure);
    expect(without).toBeLessThan(SEEDS.length / 2);
    expect(figures.every((f) => f !== null)).toBe(true);
    const holding = figures.filter((f) => f!.ci95[0] <= -3 && f!.ci95[1] >= -3).length;
    expect(holding).toBeGreaterThanOrEqual(36);
  });

  it('reports no difference as a result, and does not call noise either way a finding', () => {
    const results = SEEDS.map((seed) => analyzeAB({ ...heard(0, seed), sync: [firstLayer] }, short, abOptionsForPlan(short)));
    const nothing = results.filter((r) => r.reasons.includes('interval-includes-zero'));
    expect(nothing.length).toBeGreaterThanOrEqual(36);
    for (const r of nothing) {
      expect(r.status).toBe('ok');
      expect(r.flags.quietLouder).toBe(false);
      expect(r.reasons).not.toContain('quiet-louder');
      expect(summarise(r).headline).toMatch(/^No clear difference/);
    }
  });

  it('follows a print that runs slower than planned when a later layer is marked too', () => {
    const long = makeTestPlan({ blocks: 24, minSeconds: 60, maxSeconds: 160, leadSeconds: 420, seed: 3 });
    const pace = 1.05;
    const at = (planSeconds: number): number => 500 + pace * (planSeconds - 420);
    const t = syntheticTrace({ plan: long, offsetSeconds: at(0), stretch: pace, normalDb: -40, quietDb: -46, noiseDb: 1, seed: 4 });
    const late = planBlocks(long)[20]!.start;
    const one = analyzeAB({ ...t, sync: [{ planSeconds: 420, recordingSeconds: at(420) }] }, long);
    const two = analyzeAB({ ...t, sync: [{ planSeconds: late, recordingSeconds: at(late) }, { planSeconds: 420, recordingSeconds: at(420) }] }, long);
    expect(one.difference!.meanDb).toBeLessThan(5);
    expect(two.difference!.meanDb).toBeCloseTo(6, 0);
    // An hour on one tap is said to be uncertain; the second tap, or a short print, is not.
    expect(one.reasons).toContain('single-mark');
    expect(two.reasons).not.toContain('single-mark');
    expect(analyzeAB({ ...heard(6, 1), sync: [firstLayer] }, short).reasons).not.toContain('single-mark');
    expect(two.alignment).toMatchObject({ timing: 'marks', search: null });
    expect(two.alignment!.stretch).toBeCloseTo(pace, 2);
  });

  it('refuses marks no print could produce', () => {
    const wrong = analyzeAB({ ...heard(6, 1), sync: [firstLayer, { planSeconds: 1200, recordingSeconds: firstLayer.recordingSeconds + 60 }] }, short);
    expect(wrong.status).toBe('not-aligned');
    expect(wrong.reasons).toEqual(['marks-disagree']);
    expect(judge(wrong, [heard(6, 1)]).blockers).toEqual(['marks-disagree']);
  });
});
