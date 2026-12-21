/**
 * Preparing a level trace for comparison: reduction to one-second frames and
 * the rule that discards frames dominated by something other than the printer.
 */

import { averageBandLevels } from './bands.js';
import { detectImpulses, MAX_IMPULSE_FRAME_SECONDS } from './impulses.js';
import { leq, percentileLevels } from './levels.js';
import { median, robustSigma } from './stats.js';
import type { Impulse, LevelTrace } from './types.js';

export interface AnalysisSeries {
  /** Seconds per analysis frame: the trace's frames grouped to about one second. */
  dt: number;
  /** LAeq per analysis frame, dBFS(A). NaN: no data. */
  values: Float64Array;
}

/**
 * Groups trace frames into frames of about one second by energy averaging.
 * A group with fewer than half of its frames present becomes NaN.
 */
export function toAnalysisSeries(trace: LevelTrace): AnalysisSeries {
  if (!(trace.frameSeconds > 0)) throw new RangeError('trace.frameSeconds must be positive');
  const group = Math.max(1, Math.round(1 / trace.frameSeconds));
  const n = Math.floor(trace.levels.length / group);
  const values = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    let count = 0;
    for (let j = i * group; j < (i + 1) * group; j++) {
      const v = trace.levels[j]!;
      if (v !== v) continue;
      sum += Math.pow(10, v / 10);
      count++;
    }
    values[i] = count * 2 >= group && sum > 0 ? 10 * Math.log10(sum / count) : NaN;
  }
  return { dt: group * trace.frameSeconds, values };
}

export const DEFAULT_OUTLIER_DB = 10;
export const DEFAULT_OUTLIER_WINDOW_SECONDS = 61;
/** A run of flagged frames at least this long is treated as a lasting non-printer event. */
const SUSTAINED_SECONDS = 3;

export interface OutlierScreen {
  /** 1 where the frame is discarded. */
  mask: Uint8Array;
  /** 1 where the frame belongs to a run of at least three flagged seconds (speech, a vacuum cleaner). */
  sustained: Uint8Array;
  /** The threshold that was applied, dB above the running median. */
  thresholdDb: number;
  windowSeconds: number;
  discarded: number;
}

/**
 * Flags frames that are far louder than their surroundings.
 *
 * Rule. A frame is discarded when it exceeds the median of the frames within
 * `windowSeconds` centred on it by more than max(`outlierDb`, 5 σ), where σ
 * is the robust standard deviation (1.4826 × MAD) of all frames about their
 * running medians. Each flagged run is widened by one frame on both sides to
 * take in its rising and falling edges.
 *
 * Why this shape. The rule looks only at the trace, never at the plan, so it
 * cannot favour either condition by construction. The median over a centred
 * window is unmoved by an event shorter than half the window, and it follows
 * a lasting step (the printer changing mode) without flagging it. Only loud
 * outliers are removed: an energy average is barely affected by a dip, but a
 * single second 20 dB above the rest outweighs a minute and a half of
 * printing. The printer's own clunks stay in as long as their one-second
 * level is within 10 dB of the surrounding minute.
 */
export function flagOutliers(
  series: AnalysisSeries,
  outlierDb: number = DEFAULT_OUTLIER_DB,
  windowSeconds: number = DEFAULT_OUTLIER_WINDOW_SECONDS,
): OutlierScreen {
  const { values, dt } = series;
  const n = values.length;
  let half = Math.max(2, Math.floor(windowSeconds / dt / 2));
  if (half * 2 + 1 > n) half = Math.max(1, Math.floor((n - 1) / 2));
  const residual = new Float64Array(n).fill(NaN);
  const scratch: number[] = [];
  for (let i = 0; i < n; i++) {
    const v = values[i]!;
    if (v !== v) continue;
    scratch.length = 0;
    for (let j = Math.max(0, i - half); j <= Math.min(n - 1, i + half); j++) {
      const w = values[j]!;
      if (w === w) scratch.push(w);
    }
    residual[i] = v - median(scratch);
  }
  const sigma = robustSigma(residual);
  const thresholdDb = Math.max(outlierDb, 5 * (sigma === sigma ? sigma : 0));
  const raw = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (residual[i]! > thresholdDb) raw[i] = 1;

  const sustained = new Uint8Array(n);
  const sustainedFrames = Math.max(1, Math.round(SUSTAINED_SECONDS / dt));
  for (let i = 0; i < n; ) {
    if (!raw[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < n && raw[j]) j++;
    if (j - i >= sustainedFrames) {
      for (let k = Math.max(0, i - 1); k < Math.min(n, j + 1); k++) sustained[k] = 1;
    }
    i = j;
  }
  const mask = new Uint8Array(n);
  let discarded = 0;
  for (let i = 0; i < n; i++) {
    if (raw[i] || (i > 0 && raw[i - 1]) || (i + 1 < n && raw[i + 1])) {
      mask[i] = 1;
      if (values[i] === values[i]) discarded++;
    }
  }
  return { mask, sustained, thresholdDb, windowSeconds: (half * 2 + 1) * dt, discarded };
}

/** A copy of the series with discarded frames set to NaN. */
export function applyMask(series: AnalysisSeries, mask: Uint8Array): AnalysisSeries {
  const values = Float64Array.from(series.values);
  for (let i = 0; i < values.length; i++) if (mask[i]) values[i] = NaN;
  return { dt: series.dt, values };
}

/** Impulses of a trace: the ones it carries, or detected from fast frames, or null if frames are too long. */
export function traceImpulses(trace: LevelTrace): Impulse[] | null {
  if (trace.impulses) return trace.impulses;
  if (trace.frameSeconds <= MAX_IMPULSE_FRAME_SECONDS) return detectImpulses(trace.levels, trace.frameSeconds);
  return null;
}

export interface ConditionStats {
  /** Energy average of the frames used, dBFS(A). */
  leqDb: number;
  /** Level exceeded 10 % of the time: the loud moments. */
  l10Db: number;
  /** Level exceeded half of the time. */
  l50Db: number;
  /** Level exceeded 90 % of the time: the quiet floor. */
  l90Db: number;
  /** Number of blocks (A/B) or chunks (two recordings) the figures come from. */
  blocks: number;
  /** Seconds of trace used. */
  seconds: number;
  /** Seconds discarded by the outlier rule. */
  discardedSeconds: number;
  /** Null when the trace has no fast frames to detect impulses in. */
  impulses: { count: number; perMinute: number } | null;
  /** Null when the trace carries no tone data. */
  tones: { fraction: number; medianHz: number; medianProminenceDb: number } | null;
}

/**
 * Statistics of the analysis frames selected by `use`, with impulses and
 * tones counted over the same seconds.
 */
export function conditionStats(
  trace: LevelTrace,
  series: AnalysisSeries,
  screen: OutlierScreen,
  use: Uint8Array,
  blocks: number,
  impulses: Impulse[] | null,
): ConditionStats {
  const { dt, values } = series;
  const kept: number[] = [];
  let discarded = 0;
  let impulseSeconds = 0;
  for (let i = 0; i < values.length; i++) {
    if (!use[i]) continue;
    if (!screen.sustained[i]) impulseSeconds += dt;
    const v = values[i]!;
    if (v !== v) continue;
    if (screen.mask[i]) discarded++;
    else kept.push(v);
  }
  const p = percentileLevels(kept);

  let impulseStats: ConditionStats['impulses'] = null;
  if (impulses) {
    let count = 0;
    for (const imp of impulses) {
      const i = Math.floor(imp.timeSeconds / dt);
      if (i >= 0 && i < use.length && use[i] && !screen.sustained[i]) count++;
    }
    impulseStats = { count, perMinute: impulseSeconds > 0 ? (count * 60) / impulseSeconds : NaN };
  }

  let toneStats: ConditionStats['tones'] = null;
  if (trace.tones) {
    const hz: number[] = [];
    const prominence: number[] = [];
    let seen = 0;
    const tf = trace.tones.frameSeconds;
    for (let f = 0; f < trace.tones.frequencyHz.length; f++) {
      const i = Math.floor(((f + 0.5) * tf) / dt);
      if (i >= use.length || !use[i] || screen.mask[i] || values[i] !== values[i]) continue;
      seen++;
      const freq = trace.tones.frequencyHz[f]!;
      if (freq === freq) {
        hz.push(freq);
        prominence.push(trace.tones.prominenceDb[f]!);
      }
    }
    if (seen > 0) toneStats = { fraction: hz.length / seen, medianHz: median(hz), medianProminenceDb: median(prominence) };
  }

  return {
    leqDb: leq(kept),
    l10Db: p.l10,
    l50Db: p.l50,
    l90Db: p.l90,
    blocks,
    seconds: kept.length * dt,
    discardedSeconds: discarded * dt,
    impulses: impulseStats,
    tones: toneStats,
  };
}

/** Long-term band spectrum over the band frames whose analysis frame is selected and kept. */
export function conditionSpectrum(
  trace: LevelTrace,
  series: AnalysisSeries,
  screen: OutlierScreen,
  use: Uint8Array,
): Float32Array | null {
  const bands = trace.bands;
  if (!bands) return null;
  const bandCount = bands.centresHz.length;
  return averageBandLevels(bands.levels, bandCount, (frame) => {
    const i = Math.floor(((frame + 0.5) * bands.frameSeconds) / series.dt);
    return i < use.length && use[i] === 1 && !screen.mask[i] && series.values[i] === series.values[i];
  });
}
