import { describe, expect, it } from 'vitest';
import {
  AWeightingFilter,
  aWeight,
  aWeightingDb,
  aWeightingDesignErrorDb,
  aWeightingFilterResponseDb,
  designAWeighting,
} from '../src/index.js';
import { sine } from './synth.js';

/** IEC 61672-1:2013 Table 3, nominal frequency → A-weighting in dB. Values are given to 0.1 dB. */
const IEC_TABLE: [number, number][] = [
  [10, -70.4], [12.5, -63.4], [16, -56.7], [20, -50.5], [25, -44.7], [31.5, -39.4], [40, -34.6], [50, -30.2],
  [63, -26.2], [80, -22.5], [100, -19.1], [125, -16.1], [160, -13.4], [200, -10.9], [250, -8.6], [315, -6.6],
  [400, -4.8], [500, -3.2], [630, -1.9], [800, -0.8], [1000, 0.0], [1250, 0.6], [1600, 1.0], [2000, 1.2],
  [2500, 1.3], [3150, 1.2], [4000, 1.0], [5000, 0.5], [6300, -0.1], [8000, -1.1], [10000, -2.5], [12500, -4.3],
  [16000, -6.6], [20000, -9.3],
];

/** The table is computed at exact base-ten frequencies: "31.5 Hz" is 10^1.5 Hz. */
function exactFrequency(nominalHz: number): number {
  return Math.pow(10, Math.round(10 * Math.log10(nominalHz)) / 10);
}

function rmsDb(signal: Float32Array, from: number): number {
  let sum = 0;
  for (let i = from; i < signal.length; i++) sum += signal[i]! * signal[i]!;
  return 10 * Math.log10(sum / (signal.length - from));
}

describe('analogue A-weighting curve', () => {
  it('reproduces every row of the IEC 61672 table to its printed precision', () => {
    for (const [nominal, expected] of IEC_TABLE) {
      // 0.05 dB is the rounding of the table itself.
      expect(Math.abs(aWeightingDb(exactFrequency(nominal)) - expected), `${nominal} Hz`).toBeLessThanOrEqual(0.051);
    }
  });
});

describe('digital A-weighting filter', () => {
  /**
   * Tolerance. A second-order digital section cannot follow the analogue
   * double pole at 12.2 kHz exactly when that pole sits at more than half of
   * Nyquist, which it does at 44.1 and 48 kHz; the deviation grows towards
   * Nyquist. The design keeps it under 0.25 dB up to 12.5 kHz. Below 1 kHz
   * warping is negligible and only the 1 kHz normalisation shows (0.03 dB).
   * The table adds 0.05 dB of rounding. For scale: IEC 61672 class 1 allows
   * ±1.0 dB at 4 kHz and +2.0/−3.0 dB at 10 kHz.
   */
  const CHECKS: [number, number, number][] = [
    [31.5, -39.4, 0.1],
    [100, -19.1, 0.1],
    [1000, 0.0, 0.01],
    [4000, 1.0, 0.3],
    [10000, -2.5, 0.3],
  ];

  for (const sampleRate of [44100, 48000]) {
    it(`matches the IEC table at 31.5 Hz, 100 Hz, 1 kHz, 4 kHz and 10 kHz for ${sampleRate} Hz`, () => {
      for (const [nominal, expected, tolerance] of CHECKS) {
        const got = aWeightingFilterResponseDb(sampleRate, exactFrequency(nominal));
        expect(Math.abs(got - expected), `${nominal} Hz: got ${got.toFixed(3)}`).toBeLessThanOrEqual(tolerance);
      }
    });

    it(`stays within 0.25 dB of the analogue curve from 20 Hz to 12.5 kHz for ${sampleRate} Hz`, () => {
      expect(aWeightingDesignErrorDb(sampleRate)).toBeLessThan(0.25);
      for (let f = 20; f <= 12500; f *= 1.07) {
        expect(Math.abs(aWeightingFilterResponseDb(sampleRate, f) - aWeightingDb(f)), `${f.toFixed(0)} Hz`).toBeLessThan(0.25);
      }
    });

    it(`filters real sines by the amount its response function states for ${sampleRate} Hz`, () => {
      for (const frequency of [31.62, 100, 1000, 3981, 10000]) {
        const input = sine(frequency, 0.5, 2, sampleRate);
        const output = aWeight(input, sampleRate);
        // The first half second is left out: the 20.6 Hz poles ring for a few tens of milliseconds.
        const skip = sampleRate / 2;
        const gain = rmsDb(output, skip) - rmsDb(input, skip);
        expect(Math.abs(gain - aWeightingFilterResponseDb(sampleRate, frequency)), `${frequency} Hz`).toBeLessThan(0.02);
      }
    });
  }

  it('is exactly 0 dB at 1 kHz at every supported sample rate', () => {
    for (const sampleRate of [8000, 16000, 22050, 32000, 44100, 48000, 96000]) {
      expect(Math.abs(aWeightingFilterResponseDb(sampleRate, 1000))).toBeLessThan(1e-9);
    }
  });

  it('gives the same output whether fed in one block or in many', () => {
    const sampleRate = 48000;
    const input = sine(440, 0.3, 0.5, sampleRate);
    const whole = new AWeightingFilter(sampleRate).process(input);
    const streaming = new AWeightingFilter(sampleRate);
    const pieces = new Float32Array(input.length);
    let pos = 0;
    for (const size of [1, 127, 128, 4096, 333, 100000]) {
      const end = Math.min(input.length, pos + size);
      pieces.set(streaming.process(input.subarray(pos, end)), pos);
      pos = end;
    }
    expect(pos).toBe(input.length);
    for (let i = 0; i < input.length; i += 97) expect(pieces[i]).toBeCloseTo(whole[i]!, 6);
  });

  it('forgets its history on reset', () => {
    const filter = new AWeightingFilter(48000);
    const input = sine(200, 0.5, 0.1, 48000);
    const first = Float32Array.from(filter.process(input));
    filter.reset();
    const second = filter.process(input);
    expect(Array.from(second.subarray(0, 50))).toEqual(Array.from(first.subarray(0, 50)));
  });

  it('refuses sample rates too low to hold the 1 kHz reference', () => {
    expect(() => designAWeighting(4000)).toThrow(RangeError);
  });
});
