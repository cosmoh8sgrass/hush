import { describe, expect, it } from 'vitest';
import type { KindSplit, KnockComparison, ToneRange } from '@u1-hush/acoustics';
import { knockSentences, toneSentence, whatIsLeft } from './kindwords';
import { sampleOutcome } from './sample';

const split = (steady: number, movement: number, knocks: number): KindSplit => ({ seconds: 200, leqDb: -40, shares: { steady, movement, knocks }, tone: null });
const tone = (fromHz: number, toHz: number): ToneRange => ({ share: 0.8, fromHz, toHz, fixed: false });

describe('what the kinds of sound say to do next', () => {
  it('points to the setting that acts on what is left, and to none when it is a mix', () => {
    expect(whatIsLeft(split(0.7, 0.2, 0.1))).toMatch(/steady sound.*auxiliary fan/);
    expect(whatIsLeft(split(0.2, 0.7, 0.1))).toMatch(/movement.*quieter level/);
    expect(whatIsLeft(split(0.1, 0.2, 0.7))).toMatch(/knocks.*Z acceleration/);
    expect(whatIsLeft(split(0.4, 0.45, 0.15))).toMatch(/a mix, most of it movement and steady/);
  });

  it('puts a tone down to the motors only when it moved with the speed', () => {
    // 500 and 200 mm/s along X or Y up to a diagonal.
    expect(toneSentence(tone(2500, 3536), tone(1000, 1414))).toMatch(/2\.5 kHz to 3\.5 kHz.*1\.0 kHz to 1\.4 kHz.*350 to 710 and at 140 to 280 mm\/s/);
    expect(toneSentence(tone(118, 122), tone(118, 121))).toMatch(/does not come from the moves/);
    expect(toneSentence(null, tone(1000, 1414))).toBeNull();
  });

  it('splits the sample result too', () => {
    const { kinds } = sampleOutcome();
    expect(kinds!.normal.shares.knocks).toBeGreaterThan(kinds!.quiet.shares.knocks);
  });
});

describe('what is said about knocks', () => {
  const rate = (perMinute: number, count: number, typicalPeakDb: number | null) => ({ perMinute, count, loudPerMinute: perMinute, typicalPeakDb });
  const knocks = (over: Partial<KnockComparison>): string =>
    knockSentences({ normal: rate(6, 60, -30), quiet: rate(3, 30, -34), difference: { perMinute: -3, ci95: [-4.5, -1.5] }, loudDifference: null, ...over }).join(' ');

  it('is a change only when the interval says so', () => {
    expect(knocks({})).toMatch(/^3\.0 fewer a minute.*1\.5 to 4\.5 fewer/);
    expect(knocks({})).toMatch(/4 dB softer/);
    expect(knocks({ difference: { perMinute: -1, ci95: [-3, 1] } })).toMatch(/^No clear difference.*3\.0 fewer to 1\.0 more/);
    expect(knocks({ difference: { perMinute: 2, ci95: [0.5, 3.5] } })).toMatch(/^2\.0 more.*quiet around it/);
  });

  it('is nothing at all from a handful of knocks', () => {
    expect(knocks({ normal: rate(0.5, 5, -30), quiet: rate(0.1, 1, null) })).toBe('Too few to compare: 5 heard in normal and 1 in quiet printing.');
  });
});
