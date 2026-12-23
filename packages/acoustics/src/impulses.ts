/**
 * Thumps and clunks: sudden jumps in the fast level trace.
 *
 * Rule. Frame k is an onset when its level is at least `riseDb` above the
 * median of the preceding `baselineSeconds` and the frame before it was not.
 * After an onset no new one is accepted for `refractorySeconds`, so the ring
 * of a single clunk is counted once. The peak is the highest level within
 * `peakWindowSeconds` of the onset. The level must then fall back by at least
 * half of the rise within `ringSeconds`: a sound that stays is a move or a fan
 * starting, not a knock.
 *
 * The median baseline follows slow changes without being pulled up by the
 * impulses themselves.
 */

import type { Impulse } from './types.js';

export interface ImpulseOptions {
  /** Default 6 dB. */
  riseDb?: number;
  /** Default 0.5 s. */
  refractorySeconds?: number;
  /** Default 2 s. */
  baselineSeconds?: number;
  /** Default 0.375 s. */
  peakWindowSeconds?: number;
  /** Default 0.5 s: longer than a thump rings in a furnished room. */
  ringSeconds?: number;
}

/** Longest frame for which impulse detection is meaningful: a clunk lasts 50 to 200 ms. */
export const MAX_IMPULSE_FRAME_SECONDS = 0.25;

function medianOfWindow(levels: ArrayLike<number>, from: number, to: number, scratch: number[]): number {
  scratch.length = 0;
  for (let i = from; i < to; i++) {
    const v = levels[i]!;
    if (v === v) scratch.push(v);
  }
  if (scratch.length === 0) return NaN;
  scratch.sort((a, b) => a - b);
  const mid = scratch.length >> 1;
  return scratch.length % 2 === 1 ? scratch[mid]! : (scratch[mid - 1]! + scratch[mid]!) / 2;
}

export function detectImpulses(levels: ArrayLike<number>, frameSeconds: number, options: ImpulseOptions = {}): Impulse[] {
  const riseDb = options.riseDb ?? 6;
  const refractoryFrames = Math.max(1, Math.round((options.refractorySeconds ?? 0.5) / frameSeconds));
  const baselineFrames = Math.max(4, Math.round((options.baselineSeconds ?? 2) / frameSeconds));
  const peakFrames = Math.max(1, Math.round((options.peakWindowSeconds ?? 0.375) / frameSeconds));
  const ringFrames = Math.max(1, Math.round((options.ringSeconds ?? 0.5) / frameSeconds));
  // Half a baseline window of history is the least a median can be trusted on.
  const minHistory = Math.max(4, baselineFrames >> 1);

  const out: Impulse[] = [];
  const scratch: number[] = [];
  let blockedUntil = 0;
  let previousAbove = false;
  for (let k = 0; k < levels.length; k++) {
    const level = levels[k]!;
    if (level !== level || k < minHistory) {
      previousAbove = false;
      continue;
    }
    const baseline = medianOfWindow(levels, Math.max(0, k - baselineFrames), k, scratch);
    if (baseline !== baseline || scratch.length < minHistory) {
      previousAbove = false;
      continue;
    }
    const above = level - baseline >= riseDb;
    if (above && !previousAbove && k >= blockedUntil) {
      let peak = level;
      for (let j = k + 1; j < Math.min(levels.length, k + peakFrames); j++) {
        const v = levels[j]!;
        if (v > peak) peak = v;
      }
      let gone = k + ringFrames >= levels.length;
      for (let j = k + 1; j < Math.min(levels.length, k + 1 + ringFrames) && !gone; j++) gone = !(levels[j]! > baseline + (peak - baseline) / 2);
      if (gone) {
        out.push({ timeSeconds: k * frameSeconds, peakDb: peak, riseDb: peak - baseline });
        blockedUntil = k + refractoryFrames;
      }
    }
    previousAbove = above;
  }
  return out;
}
