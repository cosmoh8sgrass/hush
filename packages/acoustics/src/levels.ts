/**
 * Levels in dB relative to digital full scale.
 *
 * Convention (AES17): a sine wave whose peaks just reach ±1.0 reads 0 dBFS.
 * With A-weighting applied the unit is written dBFS(A). These numbers are not
 * sound pressure levels: the phone's microphone sensitivity is unknown, so
 * only differences between two readings from the same phone mean anything.
 */

import { AWeightingFilter } from './weighting.js';

/** 10·log10(2): added so that a full-scale sine (mean square 0.5) reads 0 dBFS. */
export const FULL_SCALE_SINE_OFFSET_DB = 10 * Math.log10(2);

/** Reported for digital silence instead of −∞, so traces stay finite and serialisable. */
export const LEVEL_FLOOR_DB = -150;

export const FAST_FRAME_SECONDS = 0.125;
export const SLOW_FRAME_SECONDS = 1;

export function meanSquareToDb(meanSquare: number): number {
  if (!(meanSquare > 0)) return LEVEL_FLOOR_DB;
  const db = 10 * Math.log10(meanSquare) + FULL_SCALE_SINE_OFFSET_DB;
  return db < LEVEL_FLOOR_DB ? LEVEL_FLOOR_DB : db;
}

export function dbToMeanSquare(db: number): number {
  return Math.pow(10, (db - FULL_SCALE_SINE_OFFSET_DB) / 10);
}

export type Weighting = 'A' | 'Z';

/**
 * Equivalent continuous level of each consecutive frame of `frameSeconds`.
 * A trailing partial frame is dropped. Frame boundaries are placed at exact
 * multiples of `frameSeconds`, so at 44.1 kHz a 125 ms frame alternates
 * between 5512 and 5513 samples instead of drifting.
 */
export function frameLevels(
  pcm: Float32Array,
  sampleRate: number,
  frameSeconds: number = FAST_FRAME_SECONDS,
  weighting: Weighting = 'A',
): Float32Array {
  const signal = weighting === 'A' ? new AWeightingFilter(sampleRate).process(pcm) : pcm;
  const frameCount = Math.floor(pcm.length / (frameSeconds * sampleRate) + 1e-9);
  const out = new Float32Array(frameCount);
  let start = 0;
  for (let k = 0; k < frameCount; k++) {
    const end = Math.round((k + 1) * frameSeconds * sampleRate);
    let sum = 0;
    for (let i = start; i < end; i++) {
      const v = signal[i]!;
      sum += v * v;
    }
    out[k] = meanSquareToDb(sum / (end - start));
    start = end;
  }
  return out;
}

/** Level of a whole buffer. */
export function bufferLevel(pcm: Float32Array, sampleRate: number, weighting: Weighting = 'A'): number {
  const signal = weighting === 'A' ? new AWeightingFilter(sampleRate).process(pcm) : pcm;
  let sum = 0;
  for (let i = 0; i < signal.length; i++) {
    const v = signal[i]!;
    sum += v * v;
  }
  return meanSquareToDb(signal.length > 0 ? sum / signal.length : 0);
}

/**
 * Energy average of levels: 10·log10(mean(10^(L/10))). This is the Leq of
 * equal-length frames. NaN entries (no data) are skipped; NaN if nothing is left.
 */
export function leq(levels: ArrayLike<number>): number {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < levels.length; i++) {
    const v = levels[i]!;
    if (v !== v) continue;
    sum += Math.pow(10, v / 10);
    n++;
  }
  if (n === 0) return NaN;
  return 10 * Math.log10(sum / n);
}

/** Energy sum of levels, as when independent sources add: 10·log10(Σ 10^(L/10)). */
export function energySum(levels: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < levels.length; i++) {
    const v = levels[i]!;
    if (v !== v) continue;
    sum += Math.pow(10, v / 10);
  }
  return sum > 0 ? 10 * Math.log10(sum) : NaN;
}

function sortedFinite(levels: ArrayLike<number>): Float64Array {
  let n = 0;
  for (let i = 0; i < levels.length; i++) if (levels[i] === levels[i]) n++;
  const out = new Float64Array(n);
  let j = 0;
  for (let i = 0; i < levels.length; i++) {
    const v = levels[i]!;
    if (v === v) out[j++] = v;
  }
  return out.sort();
}

function quantileSorted(sorted: Float64Array, q: number): number {
  if (sorted.length === 0) return NaN;
  const pos = Math.min(Math.max(q, 0), 1) * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(lo + 1, sorted.length - 1);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

/**
 * Percentile level L_n: the level exceeded for n % of the time. L10 describes
 * the loud moments, L50 the typical level, L90 the quiet floor.
 */
export function percentileLevel(levels: ArrayLike<number>, exceededPercent: number): number {
  return quantileSorted(sortedFinite(levels), 1 - exceededPercent / 100);
}

export interface PercentileLevels {
  l10: number;
  l50: number;
  l90: number;
}

export function percentileLevels(levels: ArrayLike<number>): PercentileLevels {
  const sorted = sortedFinite(levels);
  return {
    l10: quantileSorted(sorted, 0.9),
    l50: quantileSorted(sorted, 0.5),
    l90: quantileSorted(sorted, 0.1),
  };
}

export interface BackgroundSubtraction {
  /** Level of the source alone, or null when it cannot be separated from the background. */
  db: number | null;
  /** False when the total is less than `minExcessDb` above the background. */
  reliable: boolean;
  /** How far the total sits above the background, dB. */
  excessDb: number;
  /**
   * The most the source alone can be. Equal to `db` when reliable. When not
   * reliable it is the value the subtraction would give at exactly the guard
   * (total − 3.0 dB for the default guard): a smaller excess can only mean a weaker source.
   */
  upperBoundDb: number;
}

/** Default guard, as in ISO 3744 and ISO 11201 background corrections. */
export const MIN_BACKGROUND_EXCESS_DB = 3;

/**
 * Removes a background level from a measured total by energy subtraction:
 * 10·log10(10^(total/10) − 10^(background/10)).
 *
 * As the total approaches the background the result runs away to −∞ and is
 * dominated by measurement error, so below `minExcessDb` no value is returned.
 */
export function subtractBackground(
  totalDb: number,
  backgroundDb: number,
  minExcessDb: number = MIN_BACKGROUND_EXCESS_DB,
): BackgroundSubtraction {
  const excessDb = totalDb - backgroundDb;
  if (!(excessDb >= minExcessDb)) {
    return {
      db: null,
      reliable: false,
      excessDb,
      upperBoundDb: totalDb + 10 * Math.log10(1 - Math.pow(10, -minExcessDb / 10)),
    };
  }
  const db = totalDb + 10 * Math.log10(1 - Math.pow(10, -excessDb / 10));
  return { db, reliable: true, excessDb, upperBoundDb: db };
}
