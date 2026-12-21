/**
 * One-third-octave band levels, 50 Hz to 10 kHz, from an FFT power spectrum.
 *
 * Band centres follow IEC 61260-1 base-ten spacing: fc = 1000 · 10^(n/10),
 * edges fc · 10^(±1/20). The labels are the usual nominal values.
 */

import { DEFAULT_FFT_SIZE, powerSpectrum, type PowerSpectrum } from './fft.js';
import { meanSquareToDb } from './levels.js';
import { aWeightingDb } from './weighting.js';

/** Nominal centre frequencies in Hz. */
export const THIRD_OCTAVE_CENTRES_HZ: readonly number[] = Object.freeze([
  50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300,
  8000, 10000,
]);

export const THIRD_OCTAVE_BAND_COUNT = THIRD_OCTAVE_CENTRES_HZ.length;

/** Band index of the 1 kHz band; the exact centre of band i is 1000 · 10^((i − this)/10). */
const REFERENCE_BAND_INDEX = 13;

export function thirdOctaveExactCentreHz(bandIndex: number): number {
  return 1000 * Math.pow(10, (bandIndex - REFERENCE_BAND_INDEX) / 10);
}

export function thirdOctaveEdgesHz(bandIndex: number): [number, number] {
  const fc = thirdOctaveExactCentreHz(bandIndex);
  const half = Math.pow(10, 1 / 20);
  return [fc / half, fc * half];
}

/** A-weighting in dB at each band's exact centre, for showing band levels as dBFS(A). */
export const THIRD_OCTAVE_A_WEIGHTS_DB: readonly number[] = Object.freeze(
  THIRD_OCTAVE_CENTRES_HZ.map((_, i) => aWeightingDb(thirdOctaveExactCentreHz(i))),
);

/**
 * Sums FFT bins into third-octave bands. A bin that straddles a band edge is
 * split in proportion to the overlap, so the bands partition the spectrum and
 * add up to the total power between 44.7 Hz and 11.2 kHz.
 *
 * The lowest bands are narrow compared with an FFT bin (the 50 Hz band is
 * 11.6 Hz wide, a bin of an 8192-point FFT at 48 kHz is 5.9 Hz), and the
 * window spreads a tone over about three bins, so levels below about 100 Hz
 * leak into neighbouring bands. They are indicative only.
 */
export class ThirdOctaveLayout {
  readonly sampleRate: number;
  readonly fftSize: number;
  private readonly firstBin: Int32Array;
  private readonly lastBin: Int32Array;
  private readonly firstWeight: Float64Array;
  private readonly lastWeight: Float64Array;
  private readonly valid: Uint8Array;

  constructor(sampleRate: number, fftSize: number) {
    this.sampleRate = sampleRate;
    this.fftSize = fftSize;
    const n = THIRD_OCTAVE_BAND_COUNT;
    this.firstBin = new Int32Array(n);
    this.lastBin = new Int32Array(n);
    this.firstWeight = new Float64Array(n);
    this.lastWeight = new Float64Array(n);
    this.valid = new Uint8Array(n);
    const binHz = sampleRate / fftSize;
    const nyquist = sampleRate / 2;
    for (let i = 0; i < n; i++) {
      const [lo, hi] = thirdOctaveEdgesHz(i);
      if (hi > nyquist) continue;
      this.valid[i] = 1;
      // Bin k covers (k − 0.5)·binHz to (k + 0.5)·binHz.
      const first = Math.floor(lo / binHz + 0.5);
      const last = Math.floor(hi / binHz + 0.5);
      this.firstBin[i] = first;
      this.lastBin[i] = last;
      if (first === last) {
        this.firstWeight[i] = (hi - lo) / binHz;
        this.lastWeight[i] = 0;
      } else {
        this.firstWeight[i] = first + 0.5 - lo / binHz;
        this.lastWeight[i] = hi / binHz - (last - 0.5);
      }
    }
  }

  /** Band powers in mean-square units; NaN for bands that reach above Nyquist. */
  powers(power: ArrayLike<number>, out: Float64Array = new Float64Array(THIRD_OCTAVE_BAND_COUNT)): Float64Array {
    for (let i = 0; i < THIRD_OCTAVE_BAND_COUNT; i++) {
      if (!this.valid[i]) {
        out[i] = NaN;
        continue;
      }
      const first = this.firstBin[i]!;
      const last = this.lastBin[i]!;
      let sum = power[first]! * this.firstWeight[i]!;
      for (let k = first + 1; k < last; k++) sum += power[k]!;
      if (last > first) sum += power[last]! * this.lastWeight[i]!;
      out[i] = sum;
    }
    return out;
  }

  /** Band levels in dBFS (unweighted). */
  levels(power: ArrayLike<number>, out: Float32Array = new Float32Array(THIRD_OCTAVE_BAND_COUNT)): Float32Array {
    const p = this.powers(power);
    for (let i = 0; i < THIRD_OCTAVE_BAND_COUNT; i++) out[i] = p[i] === p[i] ? meanSquareToDb(p[i]!) : NaN;
    return out;
  }
}

/** Third-octave levels in dBFS (unweighted) of a power spectrum. */
export function thirdOctaveLevels(spectrum: PowerSpectrum): Float32Array {
  return new ThirdOctaveLayout(spectrum.sampleRate, spectrum.fftSize).levels(spectrum.power);
}

/** Adds the A-weighting at each band centre: unweighted band levels in, dBFS(A) per band out. */
export function aWeightBandLevels(bandLevels: ArrayLike<number>): Float32Array {
  const out = new Float32Array(bandLevels.length);
  for (let i = 0; i < bandLevels.length; i++) out[i] = bandLevels[i]! + (THIRD_OCTAVE_A_WEIGHTS_DB[i] ?? 0);
  return out;
}

export interface LongTermSpectrum extends PowerSpectrum {
  /** Nominal band centres, Hz. */
  centresHz: readonly number[];
  /** Third-octave levels, dBFS unweighted. */
  bandsDb: Float32Array;
}

/** Long-term average spectrum of a buffer: narrow-band power plus third-octave levels. */
export function longTermSpectrum(pcm: Float32Array, sampleRate: number, fftSize: number = DEFAULT_FFT_SIZE): LongTermSpectrum {
  const spectrum = powerSpectrum(pcm, sampleRate, fftSize);
  return { ...spectrum, centresHz: THIRD_OCTAVE_CENTRES_HZ, bandsDb: thirdOctaveLevels(spectrum) };
}

/**
 * Energy average over time of band levels stored row by row (`frames × bandCount`).
 * `include(frame)` selects rows; rows holding NaN are skipped band by band.
 */
export function averageBandLevels(
  levels: Float32Array,
  bandCount: number,
  include?: (frame: number) => boolean,
): Float32Array {
  const frames = Math.floor(levels.length / bandCount);
  const sum = new Float64Array(bandCount);
  const count = new Uint32Array(bandCount);
  for (let f = 0; f < frames; f++) {
    if (include && !include(f)) continue;
    const base = f * bandCount;
    for (let b = 0; b < bandCount; b++) {
      const v = levels[base + b]!;
      if (v !== v) continue;
      sum[b] = sum[b]! + Math.pow(10, v / 10);
      count[b] = count[b]! + 1;
    }
  }
  const out = new Float32Array(bandCount);
  for (let b = 0; b < bandCount; b++) out[b] = count[b]! > 0 ? 10 * Math.log10(sum[b]! / count[b]!) : NaN;
  return out;
}
