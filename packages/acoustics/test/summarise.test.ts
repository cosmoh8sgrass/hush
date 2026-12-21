import { describe, expect, it } from 'vitest';
import {
  SILENT_DB,
  TOO_QUIET_DB,
  analyzeAB,
  assessCheck,
  compareTwoRecordings,
  interpretTrackSettings,
  makeTestPlan,
  mean,
  meanInterval,
  median,
  robustSigma,
  seededRandom,
  gaussianFrom,
  standardDeviation,
  studentTCdf,
  studentTQuantile,
  summarise,
  type CheckMeasurement,
  type Summary,
} from '../src/index.js';
import { syntheticTrace, type SyntheticTraceOptions } from './synth.js';

const plan = makeTestPlan({ blocks: 22, seed: 7 });
const trace = (o: Partial<SyntheticTraceOptions> = {}) => syntheticTrace({ plan, offsetSeconds: 37, stretch: 1.06, normalDb: -40, quietDb: -46, noiseDb: 1, ...o });

describe('summarise', () => {
  const clean = summarise(analyzeAB(trace(), plan));

  it('puts the figure, its interval and the number of block pairs in the headline', () => {
    expect(clean.headline).toMatch(/^Quiet blocks were 6\.0 dB\(A\) lower \(95 % interval 5\.\d to 6\.\d, 11 block pairs\)$/);
    expect(clean.verdictLevel).toBe('good');
  });

  it('says what the levels are and are not', () => {
    const levels = clean.lines.find((l) => l.startsWith('Normal blocks averaged'))!;
    // An energy average of levels that scatter by 1 dB sits σ²·ln(10)/20 = 0.115 dB above their mean in dB.
    expect(levels).toContain('-39.9 dBFS(A)');
    expect(levels).toContain('-45.9 dBFS(A)');
    expect(levels).toContain('not sound pressure levels');
    expect(clean.lines.join(' ')).not.toMatch(/dB SPL|\bdBA\b/);
  });

  it('translates the difference into energy, and into loudness only as a hedged rule of thumb', () => {
    // 5.96 dB is a factor of 10^0.596 = 3.9 in energy, and 1 − 2^−0.596 = 34 % by the loudness rule, shown to the nearest 5 %.
    expect(clean.lines.some((l) => l.includes('3.9 times less sound'))).toBe(true);
    const loudness = clean.lines.find((l) => l.includes('half as loud'))!;
    expect(loudness).toContain('roughly 35 % less loud');
    expect(loudness).toContain('rule of thumb');
    expect(loudness).toContain('differs between listeners');

    const ten = summarise(analyzeAB(trace({ quietDb: -50 }), plan));
    expect(ten.headline).toMatch(/^Quiet blocks were 10\.0 dB\(A\) lower/);
    expect(ten.lines.some((l) => l.includes('roughly 50 % less loud'))).toBe(true);
    expect(ten.lines.some((l) => l.includes('10 times less sound') || l.includes('9.9 times less sound'))).toBe(true);
  });

  it('reports the timing it found and how much was left out', () => {
    const timing = clean.lines.find((l) => l.startsWith('The print began'))!;
    expect(timing).toMatch(/^The print began 3[5-9] s into the recording and ran 6\.0 % slower than planned\./);
    expect(timing).toContain('11 normal blocks and 11 quiet blocks');
    expect(timing).toContain('8.0 s around each switch');
    const burst = summarise(analyzeAB(trace({ burst: { atSeconds: 1000, seconds: 20, db: -20 } }), plan));
    expect(burst.lines.some((l) => /^2\d s of sound far louder than its surroundings/.test(l))).toBe(true);
  });

  it('gives a weak verdict with the reason when the interval reaches below what can be heard', () => {
    // 1.0 dB is measured to within a tenth here, and its interval still reaches under the 1 dB most people can hear.
    const r = analyzeAB(trace({ quietDb: -41, noiseDb: 1 }), plan);
    expect(r.status).toBe('ok');
    expect(r.reasons).toContain('below-audible');
    expect(r.difference!.ci95[0]).toBeGreaterThan(0.8);
    const s = summarise(r);
    expect(s.verdictLevel).toBe('weak');
    expect(s.headline).toMatch(/^Quiet blocks were (0\.9|1\.0|1\.1) dB\(A\) lower/);
    expect(s.lines.some((l) => l.includes('may not be audible'))).toBe(true);
    // No loudness claim for a difference that may be inaudible.
    expect(s.lines.some((l) => l.includes('half as loud'))).toBe(false);

    // A small difference measured precisely and above that line is a good result, not a weak one.
    const small = analyzeAB(trace({ quietDb: -41.5, noiseDb: 1 }), plan);
    expect(small.difference!.ci95[0]).toBeGreaterThan(1);
    expect(summarise(small).verdictLevel).toBe('good');
  });

  it('warns that gain control may be hiding a difference when the browser did not say', () => {
    const unknown = trace({ quietDb: -40 });
    unknown.agcActive = 'unknown';
    const s = summarise(analyzeAB(unknown, plan));
    expect(s.verdictLevel).toBe('invalid');
    expect(s.lines.some((l) => l.includes('did not say whether automatic gain control was off'))).toBe(true);
    expect(s.lines.some((l) => l.includes('cannot tell these two cases apart'))).toBe(true);
  });

  it('uses plain words: no exclamation marks and no hype, whatever the outcome', () => {
    const steady = (db: number) => ({ frameSeconds: 1, levels: new Float32Array(600).map((_, i) => db + Math.sin(i * 1.7)) });
    const summaries: Summary[] = [
      clean,
      summarise(analyzeAB(trace({ quietDb: -40 }), plan)),
      summarise(analyzeAB(trace({ durationSeconds: 200 }), plan)),
      summarise(analyzeAB(trace({ quietDb: -37 }), plan)),
      summarise(analyzeAB(trace({ quietDb: -41, noiseDb: 2 }), plan)),
      summarise(analyzeAB(trace({ agc: { targetDb: -43, timeConstantSeconds: 80 } }), plan)),
      summarise(analyzeAB(trace({ agc: { targetDb: -43, timeConstantSeconds: 40 } }), plan)),
      summarise(analyzeAB(trace(), plan, { backgroundDb: -47 })),
      summarise(analyzeAB(trace({ frameSeconds: 0.125 }), plan)),
      summarise(compareTwoRecordings(steady(-40), steady(-46))),
      summarise(compareTwoRecordings(steady(-40), steady(-46), { backgroundDb: -70 })),
    ];
    for (const s of summaries) {
      for (const text of [s.headline, ...s.lines]) {
        expect(text).not.toContain('!');
        expect(text).not.toMatch(/amazing|incredibl|dramatic|massive|huge|stunning|whisper|silent|revolution|game.chang|blazing|super/i);
        expect(text).not.toMatch(/NaN|undefined|Infinity|-0\.0 /);
        expect(text.trim().length).toBeGreaterThan(0);
      }
      expect(['good', 'weak', 'invalid']).toContain(s.verdictLevel);
    }
  });
});

describe('microphone self-test verdicts', () => {
  const off = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
  const base: CheckMeasurement = { sampleRate: 48000, requested: off, granted: off, processor: 'worklet', seconds: 4.5, levelDb: -52.3, floorDb: -55, peak: 0.02, clippedSamples: 0 };

  it('says ready with the numbers when everything is in order', () => {
    const r = assessCheck(base);
    expect(r.usable).toBe(true);
    expect(r.verdict).toBe('Ready: 48 kHz, microphone processing off, level -52.3 dBFS(A), no clipping.');
    expect(r.warnings).toEqual([]);
    expect(assessCheck({ ...base, sampleRate: 44100 }).verdict).toContain('44.1 kHz');
  });

  it('is not usable when silent, clipping or too weak', () => {
    const silent = assessCheck({ ...base, levelDb: SILENT_DB, peak: 0 });
    expect(silent).toMatchObject({ usable: false, silent: true, tooQuiet: false });
    expect(silent.verdict).toContain('no signal');
    const clipping = assessCheck({ ...base, levelDb: -6, peak: 1, clippedSamples: 40 });
    expect(clipping).toMatchObject({ usable: false, clipping: true });
    expect(clipping.verdict).toContain('clipping');
    const weak = assessCheck({ ...base, levelDb: TOO_QUIET_DB - 1 });
    expect(weak).toMatchObject({ usable: false, tooQuiet: true, silent: false });
    expect(assessCheck({ ...base, levelDb: TOO_QUIET_DB + 1 }).usable).toBe(true);
  });

  it('warns when gain control is on or unknown, without calling the phone unusable', () => {
    const on = assessCheck({ ...base, granted: { ...off, autoGainControl: true } });
    expect(on.usable).toBe(true);
    expect(on.agcActive).toBe(true);
    expect(on.verdict).toMatch(/^Usable with care/);
    expect(on.warnings).toEqual(interpretTrackSettings({ ...off, autoGainControl: true }).warnings);
    const unknown = assessCheck({ ...base, granted: { echoCancellation: false, noiseSuppression: false } });
    expect(unknown.agcActive).toBe('unknown');
    expect(unknown.verdict).toMatch(/^Ready, with one unknown/);
    for (const r of [on, unknown, assessCheck(base)]) expect(r.verdict).not.toContain('!');
  });
});

describe('statistics behind the interval', () => {
  it("matches the tabulated 97.5 % points of Student's t", () => {
    expect(studentTQuantile(0.975, 1)).toBeCloseTo(12.706, 2);
    expect(studentTQuantile(0.975, 2)).toBeCloseTo(4.303, 2);
    expect(studentTQuantile(0.975, 10)).toBeCloseTo(2.228, 3);
    expect(studentTQuantile(0.975, 30)).toBeCloseTo(2.042, 3);
    expect(studentTQuantile(0.975, 1000)).toBeCloseTo(1.962, 3);
    expect(studentTQuantile(0.95, 5)).toBeCloseTo(2.015, 3);
    expect(studentTCdf(0, 7)).toBeCloseTo(0.5, 12);
    expect(studentTCdf(studentTQuantile(0.9, 4.5), 4.5)).toBeCloseTo(0.9, 9);
    expect(studentTCdf(-2.228, 10)).toBeCloseTo(0.025, 4);
  });

  it('builds the interval from the independent count, not from the number of values', () => {
    const values = [5, 6, 7, 6, 5, 7, 6, 6];
    const all = meanInterval(values);
    expect(all.mean).toBe(6);
    expect(all.standardDeviation).toBeCloseTo(Math.sqrt(4 / 7), 12);
    expect(all.standardError).toBeCloseTo(Math.sqrt(4 / 7) / Math.sqrt(8), 12);
    expect(all.ci95[1] - 6).toBeCloseTo(2.3646 * all.standardError, 3);
    const half = meanInterval(values, 4);
    expect(half.standardError).toBeCloseTo(Math.sqrt(4 / 7) / 2, 12);
    expect(half.ci95[1] - 6).toBeCloseTo(3.1824 * half.standardError, 3);
    expect(Number.isNaN(meanInterval([5], 1).ci95[0])).toBe(true);
  });

  it('estimates spread robustly: a few wild values do not move it', () => {
    const g = gaussianFrom(seededRandom(3));
    const values = Array.from({ length: 4000 }, () => 2 * g());
    expect(mean(values)).toBeCloseTo(0, 0);
    expect(standardDeviation(values)).toBeCloseTo(2, 1);
    expect(robustSigma(values)).toBeCloseTo(2, 1);
    for (let i = 0; i < 100; i++) values[i] = 500;
    expect(standardDeviation(values)).toBeGreaterThan(50);
    expect(robustSigma(values)).toBeCloseTo(2, 0);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
  });
});
