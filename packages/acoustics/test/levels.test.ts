import { describe, expect, it } from 'vitest';
import {
  LEVEL_FLOOR_DB,
  bufferLevel,
  energySum,
  frameLevels,
  leq,
  meanSquareToDb,
  percentileLevel,
  percentileLevels,
  subtractBackground,
} from '../src/index.js';
import { add, sine, whiteNoise } from './synth.js';

/** Frames after the filter has settled; the first frame holds the start-up transient. */
function settled(levels: Float32Array): number[] {
  return Array.from(levels.subarray(2));
}

describe('frame levels in dBFS(A)', () => {
  for (const sampleRate of [44100, 48000]) {
    it(`reads a full-scale 1 kHz sine as 0 dBFS(A) at ${sampleRate} Hz`, () => {
      const levels = settled(frameLevels(sine(1000, 1, 2, sampleRate), sampleRate, 0.125));
      expect(levels.length).toBeGreaterThanOrEqual(13);
      // 0.02 dB: a 125 ms frame holds a whole number of 1 kHz cycles to within one sample.
      for (const level of levels) expect(Math.abs(level)).toBeLessThan(0.02);
    });

    it(`reads half the amplitude 6.02 dB lower at ${sampleRate} Hz`, () => {
      const full = leq(settled(frameLevels(sine(1000, 1, 2, sampleRate), sampleRate, 0.125)));
      const half = leq(settled(frameLevels(sine(1000, 0.5, 2, sampleRate), sampleRate, 0.125)));
      expect(full - half).toBeCloseTo(20 * Math.log10(2), 3);
    });

    it(`reads two uncorrelated equal sources 3.01 dB higher than one at ${sampleRate} Hz`, () => {
      const a = whiteNoise(0.05, 20, sampleRate, 11);
      const b = whiteNoise(0.05, 20, sampleRate, 23);
      const levelA = bufferLevel(a, sampleRate);
      const levelB = bufferLevel(b, sampleRate);
      const both = bufferLevel(add(a, b), sampleRate);
      // Two finite noise samples are never exactly equal or exactly uncorrelated; 20 s brings both within 0.05 dB.
      expect(Math.abs(levelA - levelB)).toBeLessThan(0.05);
      expect(both - (levelA + levelB) / 2).toBeCloseTo(10 * Math.log10(2), 1);
      expect(Math.abs(both - (levelA + levelB) / 2 - 3.0103)).toBeLessThan(0.05);
    });
  }

  it('applies the A-weighting: a 100 Hz sine reads 19.1 dB below a 1 kHz sine of the same amplitude', () => {
    const at1k = leq(settled(frameLevels(sine(1000, 0.5, 3, 48000), 48000, 1)));
    const at100 = leq(settled(frameLevels(sine(100, 0.5, 3, 48000), 48000, 1)));
    // The exact curve gives 19.14 dB at 100 Hz (the table rounds it to 19.1); the filter is within 0.03 dB of the curve there.
    expect(Math.abs(at1k - at100 - 19.143)).toBeLessThan(0.05);
  });

  it('leaves the signal alone with Z weighting', () => {
    const level = bufferLevel(sine(100, 0.5, 1, 48000), 48000, 'Z');
    expect(level).toBeCloseTo(20 * Math.log10(0.5), 2);
  });

  it('keeps frames on exact multiples of the frame length at 44.1 kHz, where 125 ms is not a whole number of samples', () => {
    const fast = frameLevels(sine(1000, 0.5, 10, 44100), 44100, 0.125);
    const slow = frameLevels(sine(1000, 0.5, 10, 44100), 44100, 1);
    expect(fast.length).toBe(80);
    expect(slow.length).toBe(10);
    // Each second must be the energy average of its own eight fast frames, with no drift between the two grids.
    for (let s = 2; s < 10; s++) expect(leq(fast.subarray(s * 8, s * 8 + 8))).toBeCloseTo(slow[s]!, 3);
  });

  it('reports digital silence as the floor, not minus infinity', () => {
    expect(meanSquareToDb(0)).toBe(LEVEL_FLOOR_DB);
    expect(frameLevels(new Float32Array(48000), 48000, 0.125)[3]).toBe(LEVEL_FLOOR_DB);
  });
});

describe('energy averaging and percentiles', () => {
  it('averages energy, not decibels', () => {
    expect(leq([-40, -50])).toBeCloseTo(10 * Math.log10((1e-4 + 1e-5) / 2), 9);
    expect(leq([-30, -30, -30])).toBeCloseTo(-30, 9);
  });

  it('skips missing frames and returns NaN when nothing is left', () => {
    expect(leq([-40, NaN, -40])).toBeCloseTo(-40, 9);
    expect(leq([NaN, NaN])).toBeNaN();
  });

  it('adds two equal sources to 3.01 dB more', () => {
    expect(energySum([-40, -40])).toBeCloseTo(-40 + 3.0103, 3);
  });

  it('defines L_n as the level exceeded n % of the time', () => {
    const levels = Array.from({ length: 101 }, (_, i) => -60 + i * 0.2);
    const p = percentileLevels(levels);
    expect(p.l10).toBeCloseTo(-60 + 90 * 0.2, 9);
    expect(p.l50).toBeCloseTo(-60 + 50 * 0.2, 9);
    expect(p.l90).toBeCloseTo(-60 + 10 * 0.2, 9);
    expect(p.l10).toBeGreaterThan(p.l50);
    expect(p.l50).toBeGreaterThan(p.l90);
    expect(percentileLevel(levels, 10)).toBeCloseTo(p.l10, 9);
  });
});

describe('background subtraction', () => {
  it('removes a background 10 dB below the total', () => {
    const r = subtractBackground(-40, -50);
    expect(r.reliable).toBe(true);
    expect(r.db).toBeCloseTo(-40 + 10 * Math.log10(0.9), 6);
    expect(r.excessDb).toBeCloseTo(10, 9);
  });

  it('recovers a source that was summed with a known background', () => {
    const total = energySum([-45, -52]);
    expect(subtractBackground(total, -52).db).toBeCloseTo(-45, 6);
  });

  it('refuses to give a value when the total is under 3 dB above the background', () => {
    const r = subtractBackground(-40, -42);
    expect(r.reliable).toBe(false);
    expect(r.db).toBeNull();
    // What can still be said: the source is no louder than this.
    expect(r.upperBoundDb).toBeCloseTo(-40 + 10 * Math.log10(1 - Math.pow(10, -0.3)), 6);
  });

  it('refuses when the total is at or below the background, where the formula has no real answer', () => {
    expect(subtractBackground(-40, -40).db).toBeNull();
    expect(subtractBackground(-45, -40).db).toBeNull();
    expect(subtractBackground(-40, NaN).reliable).toBe(false);
  });

  it('accepts exactly 3 dB', () => {
    expect(subtractBackground(-40, -43).reliable).toBe(true);
  });
});
