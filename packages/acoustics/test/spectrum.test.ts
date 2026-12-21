import { describe, expect, it } from 'vitest';
import {
  RealFFT,
  THIRD_OCTAVE_BAND_COUNT,
  THIRD_OCTAVE_CENTRES_HZ,
  aWeightBandLevels,
  aWeightingDb,
  averageBandLevels,
  findTones,
  findTonesInSignal,
  gaussianFrom,
  longTermSpectrum,
  powerSpectrum,
  seededRandom,
  thirdOctaveEdgesHz,
  thirdOctaveLevels,
} from '../src/index.js';
import { add, sine, whiteNoise } from './synth.js';

describe('FFT', () => {
  it('agrees with a direct evaluation of the discrete Fourier transform', () => {
    const n = 64;
    const g = gaussianFrom(seededRandom(5));
    const x = Float64Array.from({ length: n }, () => g());
    const { re, im } = new RealFFT(n).forward(x);
    for (let k = 0; k < n; k++) {
      let er = 0;
      let ei = 0;
      for (let i = 0; i < n; i++) {
        er += x[i]! * Math.cos((2 * Math.PI * k * i) / n);
        ei -= x[i]! * Math.sin((2 * Math.PI * k * i) / n);
      }
      expect(re[k]).toBeCloseTo(er, 9);
      expect(im[k]).toBeCloseTo(ei, 9);
    }
  });

  it('puts a sine that fits the window exactly into one bin', () => {
    const n = 1024;
    const x = Float64Array.from({ length: n }, (_, i) => 0.7 * Math.sin((2 * Math.PI * 37 * i) / n));
    const { re, im } = new RealFFT(n).forward(x);
    for (let k = 0; k <= n / 2; k++) {
      const magnitude = Math.hypot(re[k]!, im[k]!);
      if (k === 37) expect(magnitude).toBeCloseTo((0.7 * n) / 2, 6);
      else expect(magnitude).toBeLessThan(1e-9);
    }
  });

  it('rejects sizes that are not powers of two', () => {
    expect(() => new RealFFT(1000)).toThrow(RangeError);
  });
});

describe('power spectrum', () => {
  it('sums to the mean square of the signal for noise', () => {
    const noise = whiteNoise(0.1, 10, 48000, 3);
    const spectrum = powerSpectrum(noise, 48000);
    let total = 0;
    for (const p of spectrum.power) total += p;
    expect(10 * Math.log10(total / 0.01)).toBeCloseTo(0, 1);
    expect(spectrum.segments).toBeGreaterThan(100);
  });

  it('sums to the mean square of the signal for a tone that falls between two bins', () => {
    const spectrum = powerSpectrum(sine(1002.9, 0.5, 4, 48000), 48000);
    let total = 0;
    for (const p of spectrum.power) total += p;
    expect(10 * Math.log10(total / 0.125)).toBeCloseTo(0, 2);
  });
});

describe('third-octave bands', () => {
  it('covers 50 Hz to 10 kHz in 24 bands that meet edge to edge', () => {
    expect(THIRD_OCTAVE_BAND_COUNT).toBe(24);
    expect(THIRD_OCTAVE_CENTRES_HZ[0]).toBe(50);
    expect(THIRD_OCTAVE_CENTRES_HZ[23]).toBe(10000);
    for (let i = 1; i < 24; i++) expect(thirdOctaveEdgesHz(i)[0]).toBeCloseTo(thirdOctaveEdgesHz(i - 1)[1], 9);
    const [lo, hi] = thirdOctaveEdgesHz(13);
    expect(lo).toBeCloseTo(891.25, 1);
    expect(hi).toBeCloseTo(1122.02, 1);
  });

  for (const sampleRate of [44100, 48000]) {
    it(`puts a 1 kHz tone in the 1 kHz band at ${sampleRate} Hz`, () => {
      const lts = longTermSpectrum(sine(1000, 0.5, 4, sampleRate), sampleRate);
      const index = THIRD_OCTAVE_CENTRES_HZ.indexOf(1000);
      // Amplitude 0.5 is 6.02 dB below a full-scale sine.
      expect(lts.bandsDb[index]).toBeCloseTo(-6.02, 1);
      for (let i = 0; i < THIRD_OCTAVE_BAND_COUNT; i++) {
        if (i !== index) expect(lts.bandsDb[i]!, `band ${THIRD_OCTAVE_CENTRES_HZ[i]}`).toBeLessThan(lts.bandsDb[index]! - 40);
      }
    });
  }

  it('puts tones at other centres in their own bands', () => {
    for (const [frequency, centre] of [[100, 100], [250, 250], [4000, 4000], [9000, 10000], [1100, 1000], [1130, 1250]] as const) {
      const bands = thirdOctaveLevels(powerSpectrum(sine(frequency, 0.25, 4, 48000), 48000));
      let loudest = 0;
      for (let i = 1; i < bands.length; i++) if (bands[i]! > bands[loudest]!) loudest = i;
      expect(THIRD_OCTAVE_CENTRES_HZ[loudest], `${frequency} Hz`).toBe(centre);
    }
  });

  it('shows white noise rising 1 dB per band, as bandwidth grows with frequency', () => {
    const bands = thirdOctaveLevels(powerSpectrum(whiteNoise(0.1, 30, 48000, 9), 48000));
    // From 200 Hz up each band holds enough bins for the average to be steady.
    for (let i = 6; i + 10 < THIRD_OCTAVE_BAND_COUNT; i++) expect(bands[i + 10]! - bands[i]!).toBeCloseTo(10, 0);
    const [lo] = thirdOctaveEdgesHz(0);
    const [, hi] = thirdOctaveEdgesHz(23);
    let total = 0;
    for (const level of bands) total += Math.pow(10, level / 10);
    // White noise of RMS 0.1 has (hi − lo) / 24000 of its power in the band range; +3.01 for the dBFS convention.
    const expected = 10 * Math.log10(0.01 * ((hi - lo) / 24000)) + 3.0103;
    expect(10 * Math.log10(total)).toBeCloseTo(expected, 1);
  });

  it('marks bands above Nyquist as missing instead of inventing a level', () => {
    const bands = thirdOctaveLevels(powerSpectrum(whiteNoise(0.1, 2, 16000, 1), 16000));
    expect(bands[THIRD_OCTAVE_CENTRES_HZ.indexOf(6300)]).not.toBeNaN();
    expect(bands[THIRD_OCTAVE_CENTRES_HZ.indexOf(8000)]).toBeNaN();
    expect(bands[THIRD_OCTAVE_CENTRES_HZ.indexOf(10000)]).toBeNaN();
  });

  it('A-weights band levels by the curve at each centre', () => {
    const flat = new Float32Array(THIRD_OCTAVE_BAND_COUNT).fill(-30);
    const weighted = aWeightBandLevels(flat);
    expect(weighted[THIRD_OCTAVE_CENTRES_HZ.indexOf(1000)]).toBeCloseTo(-30, 5);
    expect(weighted[THIRD_OCTAVE_CENTRES_HZ.indexOf(100)]).toBeCloseTo(-30 + aWeightingDb(100), 3);
  });

  it('averages band frames in energy and honours the frame filter', () => {
    const levels = Float32Array.from([-40, -20, -50, -20, NaN, -20]);
    const all = averageBandLevels(levels, 2);
    expect(all[0]).toBeCloseTo(10 * Math.log10((1e-4 + 1e-5) / 2), 4);
    expect(all[1]).toBeCloseTo(-20, 5);
    expect(averageBandLevels(levels, 2, (f) => f === 1)[0]).toBeCloseTo(-50, 5);
  });
});

describe('tonality', () => {
  it('finds a tone injected into noise, with its frequency and level', () => {
    const sampleRate = 48000;
    const amplitude = 0.02;
    const signal = add(whiteNoise(0.05, 8, sampleRate, 4), sine(1234, amplitude, 8, sampleRate));
    const tones = findTonesInSignal(signal, sampleRate);
    expect(tones.length).toBe(1);
    expect(Math.abs(tones[0]!.frequencyHz - 1234)).toBeLessThan(3);
    expect(tones[0]!.levelDb).toBeCloseTo(20 * Math.log10(amplitude), 0);
    expect(tones[0]!.prominenceDb).toBeGreaterThan(15);
  });

  it('finds none in plain noise', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      expect(findTonesInSignal(whiteNoise(0.05, 4, 48000, seed), 48000), `seed ${seed}`).toEqual([]);
      expect(findTonesInSignal(whiteNoise(0.05, 4, 44100, seed + 50), 44100), `seed ${seed}`).toEqual([]);
    }
  });

  it('does not report a tone that is below the prominence threshold', () => {
    // Noise of RMS 0.05 puts 3.05e-6 of power into five bins; a tone of amplitude 0.0025 has the same power,
    // so tone plus noise stands 3 dB above the noise alone: audible to the detector, but under its 8 dB bar.
    const signal = add(whiteNoise(0.05, 8, 48000, 4), sine(1234, 0.0025, 8, 48000));
    expect(findTonesInSignal(signal, 48000)).toEqual([]);
    expect(findTonesInSignal(signal, 48000, { minProminenceDb: 2 }).some((t) => Math.abs(t.frequencyHz - 1234) < 3)).toBe(true);
  });

  it('lists several tones, most prominent first, and reports each once', () => {
    const sampleRate = 48000;
    const signal = add(add(whiteNoise(0.05, 8, sampleRate, 8), sine(600, 0.05, 8, sampleRate)), sine(3200, 0.01, 8, sampleRate));
    const tones = findTones(powerSpectrum(signal, sampleRate));
    expect(tones.length).toBe(2);
    expect(Math.abs(tones[0]!.frequencyHz - 600)).toBeLessThan(3);
    expect(Math.abs(tones[1]!.frequencyHz - 3200)).toBeLessThan(3);
    expect(tones[0]!.prominenceDb).toBeGreaterThan(tones[1]!.prominenceDb);
  });

  it('respects the frequency limits', () => {
    const signal = add(whiteNoise(0.02, 8, 48000, 2), sine(12000, 0.05, 8, 48000));
    expect(findTonesInSignal(signal, 48000)).toEqual([]);
    expect(findTonesInSignal(signal, 48000, { maxHz: 16000 }).length).toBe(1);
  });
});
