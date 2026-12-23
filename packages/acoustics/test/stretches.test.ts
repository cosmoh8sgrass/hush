import { describe, expect, it } from 'vitest';
import {
  QUICK_STRETCHES,
  abOptionsForPlan,
  analyzeAB,
  decodeResult,
  encodeResult,
  exportRecording,
  gaussianFrom,
  importRecording,
  judge,
  planOfStretches,
  seededRandom,
  shareResult,
  summarise,
  syntheticRecording,
  makeTestPlan,
  type Recording,
  type Stretch,
} from '../src/index.js';

const LISTEN = 30;
const NORMAL_DB = -40;

/** Eight stretches switched by hand, with the seconds in between far louder than either side, as when the owner stands there typing. */
function quickTest(reductionDb: number, noiseDb = 1, seed = 5): { recording: Recording; stretches: Stretch[] } {
  const g = gaussianFrom(seededRandom(seed));
  const stretches: Stretch[] = [];
  for (let i = 0, t = 7.25; i < QUICK_STRETCHES; i++, t += LISTEN + 17.5) stretches.push({ quiet: i % 2 === 1, start: t, end: t + LISTEN });
  const blank = syntheticRecording({ plan: makeTestPlan({ blocks: 2, seed: 1 }), offsetSeconds: 0, stretch: 1, noiseDb: 1, normalDb: NORMAL_DB, quietDb: NORMAL_DB, seed });
  const levels = new Float32Array(Math.ceil((stretches[7]!.end + 5) / 0.125));
  for (let i = 0; i < levels.length; i++) {
    const inside = stretches.find((s) => i * 0.125 >= s.start && (i + 1) * 0.125 <= s.end);
    levels[i] = (inside ? (inside.quiet ? NORMAL_DB - reductionDb : NORMAL_DB) : NORMAL_DB + 6) + noiseDb * g();
  }
  const { plan, sync } = planOfStretches(stretches, 'night');
  const recording: Recording = { ...blank, processor: 'worklet', levels, impulses: [], bands: undefined, tones: undefined, gaps: [], clippedSeconds: [], durationSeconds: levels.length * 0.125, plan, sync };
  return { recording, stretches };
}

const analyse = (recording: Recording) => analyzeAB(recording, recording.plan!, abOptionsForPlan(recording.plan!));

describe('the quick test', () => {
  it('measures the difference from the stretches alone, with nothing of the time between them', () => {
    const result = analyse(quickTest(5).recording);
    expect(result.alignment!.timing).toBe('hand');
    expect(result.normal!.blocks).toBe(4);
    expect(result.quiet!.blocks).toBe(4);
    expect(result.difference!.meanDb).toBeCloseTo(5, 0);
    expect(Math.abs(result.difference!.meanDb - 5)).toBeLessThan(0.3);
    expect(judge(result, [quickTest(5).recording]).trust).toBe('solid');
  });

  it('gives "no clear difference" when there was none, and no figure from fewer than four of each', () => {
    const none = quickTest(0).recording;
    const verdict = judge(analyse(none), [none]);
    expect(verdict.figure!.ci95[0]).toBeLessThan(0);
    expect(verdict.figure!.ci95[1]).toBeGreaterThan(0);
    expect(verdict.trust).toBe('reserved');
    expect(summarise(analyse(none)).headline).toMatch(/^No clear difference/);

    const { recording, stretches } = quickTest(5);
    const short = { ...recording, ...planOfStretches(stretches.slice(0, 6), 'night') };
    expect(judge(analyse(short), [short])).toMatchObject({ trust: 'none', figure: null, blockers: ['few-blocks'] });
  });

  it('gives the true difference from two places when the phone was moved, and says that it was', () => {
    const { recording, stretches } = quickTest(5);
    const at = stretches[4]!.start - 6;
    // Four stretches here, four from a place where the phone hears everything 7 dB softer.
    const levels = recording.levels.map((v, i) => (i * 0.125 > at ? v - 7 : v));
    const unnoticed = analyse({ ...recording, levels, moves: [] });
    expect(unnoticed.difference!.ci95[1] - unnoticed.difference!.ci95[0]).toBeGreaterThan(4);
    const noticed = { ...recording, levels, moves: [{ atSeconds: at, seconds: 2 }] };
    const result = analyse(noticed);
    expect(result.difference!.n).toBe(4);
    expect(Math.abs(result.difference!.meanDb - 5)).toBeLessThan(0.3);
    expect(result.difference!.ci95[1] - result.difference!.ci95[0]).toBeLessThan(1.5);
    expect(result.reasons).toEqual(['phone-moved']);
    const verdict = judge(result, [noticed]);
    expect(verdict.trust).toBe('reserved');
    expect(summarise(result).cautions.join(' ')).toContain('The phone was moved');
    expect(decodeResult(encodeResult(shareResult({ result, verdict, recordings: [noticed], hushVersion: '1.2.3' }))).reasons).toContain('phone-moved');
  });

  it('gives no figure when moves leave too few pairs, and names the moves', () => {
    const { recording, stretches } = quickTest(5);
    const moved = { ...recording, moves: [1, 4].map((i) => ({ atSeconds: stretches[i]!.start + 10, seconds: 2 })) };
    expect(judge(analyse(moved), [moved])).toMatchObject({ trust: 'none', figure: null, blockers: ['few-blocks', 'phone-moved'] });
  });

  it('is not disturbed by a phone that was put down before the first stretch', () => {
    const { recording } = quickTest(5);
    expect(analyse({ ...recording, moves: [{ atSeconds: 1, seconds: 3 }] }).reasons).toEqual([]);
  });

  it('is described as switched by hand, not as a print that kept to a plan', () => {
    const text = summarise(analyse(quickTest(5).recording)).lines.join(' ');
    expect(text).toContain('switched by hand');
    expect(text).toContain('4 normal stretches and 4 quiet stretches');
    expect(text).not.toContain('planned');
  });

  it('keeps that it was by hand in a saved file and in the result code', () => {
    const { recording } = quickTest(5);
    const reopened = importRecording(exportRecording(recording));
    const result = analyse(reopened);
    expect(result.difference!.meanDb).toBeCloseTo(analyse(recording).difference!.meanDb, 2);
    const shared = shareResult({ result, verdict: judge(result, [reopened]), recordings: [reopened], hushVersion: '1.2.3' });
    expect(decodeResult(encodeResult(shared)).plan).toMatchObject({ byHand: true, quietLevel: 'night', blocks: 8 });
    // A code made before there was a quick test has no flags byte, and must read as before.
    const old = encodeResult({ ...shared, plan: { ...shared.plan!, byHand: false } });
    expect(decodeResult(old).plan!.byHand).toBe(false);
  });
});
