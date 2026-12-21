/**
 * The simple case: one recording of a normal print and one of a quiet print,
 * no plan. Weaker than the interleaved A/B test, because anything that
 * changed between the two recordings (the room, the phone's position, the
 * part of the print being made) ends up in the difference.
 */

import { AUDIBLE_DIFFERENCE_DB, buildSpectra, type ABSpectra, type Confidence } from './ab.js';
import {
  conditionSpectrum,
  conditionStats,
  DEFAULT_OUTLIER_DB,
  DEFAULT_OUTLIER_WINDOW_SECONDS,
  flagOutliers,
  toAnalysisSeries,
  traceImpulses,
  type ConditionStats,
} from './frames.js';
import { leq, MIN_BACKGROUND_EXCESS_DB } from './levels.js';
import { standardDeviation, studentTQuantile } from './stats.js';
import type { LevelTrace } from './types.js';

export interface CompareOptions {
  /** Length of the chunks the spread is estimated from. Default 30 s. */
  chunkSeconds?: number;
  outlierDb?: number;
  outlierWindowSeconds?: number;
  /** Room level with the printer idle, dBFS(A). Falls back to the recordings' own `backgroundDb`. */
  backgroundDb?: number;
}

export type CompareReason =
  /** A recording is too short to give at least two chunks. */
  | 'too-short'
  | 'interval-includes-zero'
  | 'below-audible'
  /** No background level was supplied, so a change in the room between the recordings cannot be ruled out. */
  | 'background-unknown'
  /** The quieter recording is less than 10 dB above the background, so a change in the room could matter. */
  | 'background-close'
  | 'near-background'
  | 'clipping'
  | 'agc-on'
  /** The two recordings differ in sample rate or in reported microphone processing. */
  | 'setup-differs'
  | 'quiet-louder';

export interface ComparisonResult {
  kind: 'two-recordings';
  status: 'ok' | 'too-short';
  confidence: Confidence;
  reasons: CompareReason[];
  flags: {
    aboveBackground: boolean | 'unknown';
    clipping: boolean;
    sameSetup: boolean | 'unknown';
    quietLouder: boolean;
  };
  difference: {
    /** LAeq of the normal recording minus LAeq of the quiet one, dB. */
    meanDb: number;
    standardErrorDb: number;
    /**
     * 95 % interval from the chunk-to-chunk spread inside each recording
     * (Welch's t). It does not cover changes between the recordings.
     */
    ci95: [number, number];
    chunksNormal: number;
    chunksQuiet: number;
  } | null;
  normal: ConditionStats | null;
  quiet: ConditionStats | null;
  percentileDifference: { l10Db: number; l50Db: number; l90Db: number } | null;
  backgroundDb: number | null;
  spectra: ABSpectra | null;
}

/** Background this far below the quieter recording changes its level by under 0.5 dB even if the background doubles. */
const SAFE_BACKGROUND_EXCESS_DB = 10;

function chunkLevels(values: Float64Array, mask: Uint8Array, framesPerChunk: number): number[] {
  const out: number[] = [];
  for (let start = 0; start + framesPerChunk <= values.length; start += framesPerChunk) {
    const kept: number[] = [];
    for (let i = start; i < start + framesPerChunk; i++) {
      const v = values[i]!;
      if (v === v && !mask[i]) kept.push(v);
    }
    if (kept.length * 2 >= framesPerChunk) out.push(leq(kept));
  }
  return out;
}

function reduce(trace: LevelTrace, options: CompareOptions) {
  const series = toAnalysisSeries(trace);
  const screen = flagOutliers(series, options.outlierDb ?? DEFAULT_OUTLIER_DB, options.outlierWindowSeconds ?? DEFAULT_OUTLIER_WINDOW_SECONDS);
  const use = new Uint8Array(series.values.length).fill(1);
  const framesPerChunk = Math.max(1, Math.round((options.chunkSeconds ?? 30) / series.dt));
  const chunks = chunkLevels(series.values, screen.mask, framesPerChunk);
  const stats = conditionStats(trace, series, screen, use, chunks.length, traceImpulses(trace));
  const clippedShare = (trace.clippedSeconds?.length ?? 0) / Math.max(1, series.values.length * series.dt);
  return { series, screen, use, chunks, stats, clippedShare };
}

function setupOf(trace: LevelTrace): { sampleRate?: number; agc?: boolean | 'unknown' } {
  const r = trace as Partial<{ sampleRate: number }>;
  return { sampleRate: r.sampleRate, agc: trace.agcActive };
}

/** Compares a recording of normal printing (`normalTrace`) with one of quiet printing (`quietTrace`). */
export function compareTwoRecordings(normalTrace: LevelTrace, quietTrace: LevelTrace, options: CompareOptions = {}): ComparisonResult {
  const a = reduce(normalTrace, options);
  const b = reduce(quietTrace, options);
  const given = options.backgroundDb ?? quietTrace.backgroundDb ?? normalTrace.backgroundDb;
  const backgroundDb = given !== undefined && Number.isFinite(given) ? given : null;

  if (a.chunks.length < 2 || b.chunks.length < 2) {
    return {
      kind: 'two-recordings',
      status: 'too-short',
      confidence: 'none',
      reasons: ['too-short'],
      flags: { aboveBackground: 'unknown', clipping: false, sameSetup: 'unknown', quietLouder: false },
      difference: null,
      normal: null,
      quiet: null,
      percentileDifference: null,
      backgroundDb,
      spectra: null,
    };
  }

  const meanDb = a.stats.leqDb - b.stats.leqDb;
  const va = Math.pow(standardDeviation(a.chunks), 2) / a.chunks.length;
  const vb = Math.pow(standardDeviation(b.chunks), 2) / b.chunks.length;
  const se = Math.sqrt(va + vb);
  // Welch–Satterthwaite degrees of freedom for two samples of unequal variance.
  const df = se > 0 ? Math.pow(va + vb, 2) / (Math.pow(va, 2) / (a.chunks.length - 1) + Math.pow(vb, 2) / (b.chunks.length - 1)) : a.chunks.length + b.chunks.length - 2;
  const t = studentTQuantile(0.975, Math.max(1, df));
  const ci95: [number, number] = [meanDb - t * se, meanDb + t * se];

  const quietLouder = meanDb < 0;
  const lower = Math.min(a.stats.leqDb, b.stats.leqDb);
  const aboveBackground: boolean | 'unknown' = backgroundDb === null ? 'unknown' : lower - backgroundDb >= MIN_BACKGROUND_EXCESS_DB;
  const clipping = Math.max(a.clippedShare, b.clippedShare) > 0.01;
  const sa = setupOf(normalTrace);
  const sb = setupOf(quietTrace);
  const sameSetup: boolean | 'unknown' =
    sa.sampleRate === undefined || sb.sampleRate === undefined ? 'unknown' : sa.sampleRate === sb.sampleRate && sa.agc === sb.agc;
  const agcOn = normalTrace.agcActive === true || quietTrace.agcActive === true;

  const magnitudeLow = quietLouder ? -ci95[1] : ci95[0];
  const reasons: CompareReason[] = [];
  if (quietLouder) reasons.push('quiet-louder');
  if (!(magnitudeLow > 0)) reasons.push('interval-includes-zero');
  else if (!(magnitudeLow >= AUDIBLE_DIFFERENCE_DB)) reasons.push('below-audible');
  if (backgroundDb === null) reasons.push('background-unknown');
  else if (aboveBackground === false) reasons.push('near-background');
  else if (lower - backgroundDb < SAFE_BACKGROUND_EXCESS_DB) reasons.push('background-close');
  if (clipping) reasons.push('clipping');
  if (agcOn) reasons.push('agc-on');
  if (sameSetup === false) reasons.push('setup-differs');

  const normalSpectrum = conditionSpectrum(normalTrace, a.series, a.screen, a.use);
  const quietSpectrum = conditionSpectrum(quietTrace, b.series, b.screen, b.use);
  const spectra: ABSpectra | null =
    normalTrace.bands && normalSpectrum && quietSpectrum && normalSpectrum.length === quietSpectrum.length
      ? buildSpectra(normalTrace.bands.centresHz, normalSpectrum, quietSpectrum)
      : null;

  return {
    kind: 'two-recordings',
    status: 'ok',
    confidence: reasons.length === 0 ? 'high' : 'low',
    reasons,
    flags: { aboveBackground, clipping, sameSetup, quietLouder },
    difference: { meanDb, standardErrorDb: se, ci95, chunksNormal: a.chunks.length, chunksQuiet: b.chunks.length },
    normal: a.stats,
    quiet: b.stats,
    percentileDifference: {
      l10Db: a.stats.l10Db - b.stats.l10Db,
      l50Db: a.stats.l50Db - b.stats.l50Db,
      l90Db: a.stats.l90Db - b.stats.l90Db,
    },
    backgroundDb,
    spectra,
  };
}
