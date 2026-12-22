import type { QuietLevelId } from '../engine/types';

export type RidgeLevel = 'normal' | QuietLevelId;

export interface RidgeData {
  /** 0-based layers of the four-colour sample the hills were taken from, back to front. */
  layers: number[];
  /** Predicted length of the whole print at each level, heating included. */
  seconds: Record<RidgeLevel, number>;
  /** Share by which each level lengthens the one-colour sample when all of it is quiet. */
  slowdown: Record<QuietLevelId, number>;
  /** Per layer, the fastest planned speed in each slice of it: base64 bytes, in units of 2 mm/s. */
  halfSpeeds: Record<RidgeLevel, string[]>;
}

/** The fastest a stock U1 profile travels, mm/s: the top of the height scale. */
export const TOP_SPEED = 500;

/** How fast a flank falls away from a peak, mm/s per slice. It turns bursts of speed into hills. */
const FLANK = 26;
/** Softens the summits, in slices. */
const SOFTEN = [0.06, 0.24, 0.4, 0.24, 0.06];

function flanks(speeds: Float32Array): void {
  for (let i = 1; i < speeds.length; i++) speeds[i] = Math.max(speeds[i]!, speeds[i - 1]! - FLANK);
  for (let i = speeds.length - 2; i >= 0; i--) speeds[i] = Math.max(speeds[i]!, speeds[i + 1]! - FLANK);
}

function soften(speeds: Float32Array): Float32Array {
  const last = speeds.length - 1;
  return speeds.map((_, i) => SOFTEN.reduce((sum, weight, k) => sum + weight * speeds[Math.min(last, Math.max(0, i + k - 2))]!, 0));
}

/** The outline of one layer, mm/s: every peak is at a planned speed, the slopes between them are drawn. */
export function outline(encoded: string): Float32Array {
  const bytes = atob(encoded);
  const speeds = Float32Array.from(bytes, (c) => c.charCodeAt(0) * 2);
  flanks(speeds);
  return soften(speeds);
}
