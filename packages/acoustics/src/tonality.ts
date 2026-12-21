/**
 * Prominent narrow peaks in a spectrum: stepper-motor whine, fan blade tones.
 *
 * Criterion. A spectral peak counts as a tone when the power in the five FFT
 * bins centred on it (the width of a windowed sine) exceeds the power that
 * broadband noise would put in those five bins by at least `minProminenceDb`.
 * The noise estimate is five times the median bin power in the surrounding
 * third of an octave, leaving out the bins next to the peak. The median is
 * used because it ignores other tones in the neighbourhood.
 *
 * This is a simplified relative of the tone-to-noise ratio in ECMA-418-1.
 * It is a detector for "is there a whine and where", not a rated tonality figure.
 */

import { DEFAULT_FFT_SIZE, powerSpectrum, type PowerSpectrum } from './fft.js';
import { meanSquareToDb } from './levels.js';

export interface Tone {
  frequencyHz: number;
  /** Level of the tone alone (noise estimate removed), dBFS unweighted. */
  levelDb: number;
  /** Tone power over the noise power in the same five bins, dB. */
  prominenceDb: number;
}

export interface ToneOptions {
  /** Default 8 dB. */
  minProminenceDb?: number;
  /** Default 50 Hz. */
  minHz?: number;
  /** Default 10 kHz. */
  maxHz?: number;
  /** Default 8. */
  maxTones?: number;
}

/** Half-width in bins of the window main lobe summed as "the tone". */
const TONE_HALF_WIDTH = 2;
/** Bins each side of the peak left out of the noise estimate (main lobe plus first side lobe). */
const EXCLUDED_HALF_WIDTH = 4;
/** The noise estimate uses at least this many bins on each side, however narrow a third-octave is. */
const MIN_NEIGHBOUR_BINS = 12;
/** Ratio of the upper to the centre frequency of a third-octave: 2^(1/6). */
const SIXTH_OCTAVE = Math.pow(2, 1 / 6);

function medianOf(values: number[]): number {
  values.sort((a, b) => a - b);
  const mid = values.length >> 1;
  return values.length % 2 === 1 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
}

/** Finds prominent tones in a power spectrum, strongest prominence first. */
export function findTones(spectrum: PowerSpectrum, options: ToneOptions = {}): Tone[] {
  const minProminenceDb = options.minProminenceDb ?? 8;
  const minHz = options.minHz ?? 50;
  const maxHz = Math.min(options.maxHz ?? 10000, spectrum.sampleRate / 2);
  const maxTones = options.maxTones ?? 8;
  const { power, binHz } = spectrum;
  const top = power.length - 1;

  const kMin = Math.max(TONE_HALF_WIDTH + 1, Math.ceil(minHz / binHz));
  const kMax = Math.min(top - TONE_HALF_WIDTH - 1, Math.floor(maxHz / binHz));
  const found: (Tone & { bin: number })[] = [];
  const neighbours: number[] = [];

  for (let k = kMin; k <= kMax; k++) {
    const p = power[k]!;
    if (!(p > power[k - 1]! && p >= power[k + 1]!)) continue;

    let span = Math.ceil(k * (SIXTH_OCTAVE - 1));
    if (span < EXCLUDED_HALF_WIDTH + MIN_NEIGHBOUR_BINS) span = EXCLUDED_HALF_WIDTH + MIN_NEIGHBOUR_BINS;
    neighbours.length = 0;
    for (let j = Math.max(1, k - span); j <= Math.min(top, k + span); j++) {
      if (Math.abs(j - k) > EXCLUDED_HALF_WIDTH) neighbours.push(power[j]!);
    }
    if (neighbours.length < MIN_NEIGHBOUR_BINS) continue;
    // Floored so a synthetic tone in digital silence gives a large finite prominence, not a division by zero.
    const noisePerBin = Math.max(medianOf(neighbours), 1e-30);

    let tonePower = 0;
    let weighted = 0;
    for (let j = k - TONE_HALF_WIDTH; j <= k + TONE_HALF_WIDTH; j++) {
      tonePower += power[j]!;
      weighted += power[j]! * j;
    }
    const noisePower = noisePerBin * (2 * TONE_HALF_WIDTH + 1);
    const prominenceDb = 10 * Math.log10(tonePower / noisePower);
    if (prominenceDb < minProminenceDb) continue;
    found.push({
      bin: k,
      frequencyHz: (weighted / tonePower) * binHz,
      levelDb: meanSquareToDb(tonePower - noisePower),
      prominenceDb,
    });
  }

  found.sort((a, b) => b.prominenceDb - a.prominenceDb);
  const kept: (Tone & { bin: number })[] = [];
  for (const candidate of found) {
    // Two local maxima inside one main lobe are the same tone.
    if (kept.some((t) => Math.abs(t.bin - candidate.bin) <= EXCLUDED_HALF_WIDTH)) continue;
    kept.push(candidate);
    if (kept.length >= maxTones) break;
  }
  return kept.map(({ frequencyHz, levelDb, prominenceDb }) => ({ frequencyHz, levelDb, prominenceDb }));
}

/** Tones in the long-term average spectrum of a buffer. */
export function findTonesInSignal(
  pcm: Float32Array,
  sampleRate: number,
  options: ToneOptions & { fftSize?: number } = {},
): Tone[] {
  return findTones(powerSpectrum(pcm, sampleRate, options.fftSize ?? DEFAULT_FFT_SIZE), options);
}
