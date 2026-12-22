import { describe, expect, it } from 'vitest';
import { detectImpulses, frameLevels, gaussianFrom, seededRandom } from '../src/index.js';
import { sine, whiteNoise } from './synth.js';

const SAMPLE_RATE = 48000;

/** Adds a 30 ms burst of noise, a stand-in for a clunk, starting at `atSeconds`. */
function addClick(signal: Float32Array, atSeconds: number, rms: number, seed: number): void {
  const g = gaussianFrom(seededRandom(seed));
  const start = Math.round(atSeconds * SAMPLE_RATE);
  const length = Math.round(0.03 * SAMPLE_RATE);
  for (let i = start; i < start + length && i < signal.length; i++) signal[i] = signal[i]! + rms * g();
}

describe('impulse counter', () => {
  it('counts injected clicks and places them in time', () => {
    const signal = whiteNoise(0.01, 20, SAMPLE_RATE, 1);
    const times = [2.03, 4.5, 7.31, 9.0, 12.66, 15.2, 18.44];
    times.forEach((t, i) => addClick(signal, t, 0.3, 100 + i));
    const impulses = detectImpulses(frameLevels(signal, SAMPLE_RATE, 0.125), 0.125);
    expect(impulses.length).toBe(times.length);
    impulses.forEach((impulse, i) => {
      // The onset is reported as the start of the 125 ms frame that holds it.
      expect(impulse.timeSeconds).toBeLessThanOrEqual(times[i]!);
      expect(times[i]! - impulse.timeSeconds).toBeLessThan(0.125);
      expect(impulse.riseDb).toBeGreaterThan(6);
    });
  });

  it('reports the peak level and the rise above the level before', () => {
    const signal = whiteNoise(0.01, 6, SAMPLE_RATE, 2);
    addClick(signal, 3.0, 0.3, 7);
    const levels = frameLevels(signal, SAMPLE_RATE, 0.125);
    const [impulse] = detectImpulses(levels, 0.125);
    expect(impulse).toBeDefined();
    let highest = -Infinity;
    for (const level of levels) highest = Math.max(highest, level);
    expect(impulse!.peakDb).toBeCloseTo(highest, 5);
    expect(impulse!.riseDb).toBeCloseTo(highest - levels[20]!, 0);
  });

  it('ignores a steady tone', () => {
    expect(detectImpulses(frameLevels(sine(440, 0.3, 20, SAMPLE_RATE), SAMPLE_RATE, 0.125), 0.125)).toEqual([]);
  });

  it('ignores steady noise', () => {
    for (const seed of [1, 2, 3]) {
      expect(detectImpulses(frameLevels(whiteNoise(0.05, 30, SAMPLE_RATE, seed), SAMPLE_RATE, 0.125), 0.125)).toEqual([]);
    }
  });

  it('ignores clicks that raise the frame level by less than the threshold', () => {
    const signal = whiteNoise(0.01, 10, SAMPLE_RATE, 4);
    // A 30 ms burst at twice the background RMS adds 0.24 × 4 = 0.96 times the frame's energy: a rise of about 3 dB.
    addClick(signal, 5.0, 0.02, 9);
    expect(detectImpulses(frameLevels(signal, SAMPLE_RATE, 0.125), 0.125)).toEqual([]);
  });

  it('does not count a sound that stays, and counts a knock just before one', () => {
    const levels = new Float32Array(160).fill(-50);
    levels.fill(-40, 80);
    expect(detectImpulses(levels, 0.125)).toEqual([]);
    levels[60] = -30;
    levels[61] = -42;
    expect(detectImpulses(levels, 0.125).map((i) => i.timeSeconds)).toEqual([7.5]);
  });

  it('counts two clicks inside the refractory time as one, and two clicks outside it as two', () => {
    const close = whiteNoise(0.01, 8, SAMPLE_RATE, 5);
    addClick(close, 4.0, 0.3, 1);
    addClick(close, 4.3, 0.3, 2);
    expect(detectImpulses(frameLevels(close, SAMPLE_RATE, 0.125), 0.125).length).toBe(1);

    const apart = whiteNoise(0.01, 8, SAMPLE_RATE, 5);
    addClick(apart, 4.0, 0.3, 1);
    addClick(apart, 5.0, 0.3, 2);
    expect(detectImpulses(frameLevels(apart, SAMPLE_RATE, 0.125), 0.125).length).toBe(2);
  });

  it('skips frames with no data', () => {
    const levels = new Float32Array(160).fill(-50);
    levels.fill(NaN, 40, 60);
    expect(detectImpulses(levels, 0.125)).toEqual([]);
  });
});
