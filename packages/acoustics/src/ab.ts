/**
 * A/B estimate: how much quieter were the quiet blocks of an interleaved
 * test print than the normal ones.
 *
 * Steps, in order:
 *  1. Reduce the trace to one-second frames and discard frames far louder
 *     than their surroundings (`flagOutliers`).
 *  2. Place the plan in the recording. With moments the owner marked
 *     (`trace.sync`) the times are known and nothing is searched for, so the
 *     interval of step 4 holds as it stands and "no difference" is a result
 *     like any other. Without them the plan is lined up by the sound alone
 *     (`searchAlignment`), and
 *  3. the fit is checked against the same search run on the trace with the
 *     fitted pattern removed. This is the guard against reporting a number
 *     when there is nothing to measure.
 *  4. Take the level of each block, leaving out a guard interval around every
 *     switch, and average the normal − quiet differences of neighbouring blocks.
 */

import { searchAlignment, type AlignFit, type AlignParams } from './align.js';
import { clockFromMarks } from './clock.js';
import {
  applyMask,
  conditionSpectrum,
  conditionStats,
  DEFAULT_OUTLIER_DB,
  DEFAULT_OUTLIER_WINDOW_SECONDS,
  flagOutliers,
  toAnalysisSeries,
  traceImpulses,
  type AnalysisSeries,
  type ConditionStats,
  type OutlierScreen,
} from './frames.js';
import { leq, percentileLevel, subtractBackground, MIN_BACKGROUND_EXCESS_DB } from './levels.js';
import { planBlocks, type PlanBlock } from './plan.js';
import { mean, meanInterval, median, standardDeviation } from './stats.js';
import { bendsLevels, type StepTest } from './steptest.js';
import type { PhoneMove } from './stillness.js';
import type { LevelTrace, PlanTimeline, SyncPoint } from './types.js';
import { aWeightingDb } from './weighting.js';

export const DEFAULT_GUARD_SECONDS = 8;
export const DEFAULT_STRETCH_RANGE: [number, number] = [0.9, 1.15];
export const DEFAULT_MIN_BLOCK_SECONDS = 20;
export const DEFAULT_MIN_PAIRS = 4;
/** The fit must score at least this many times higher than the best fit to the residual trace. */
export const DEFAULT_ALIGNMENT_RATIO = 2;
/**
 * Smallest level change most listeners can notice for broadband sound, dB.
 * A result counts as solid only if its whole 95 % interval lies beyond it.
 */
export const AUDIBLE_DIFFERENCE_DB = 1;
/**
 * A fit that passes `alignmentRatio` but scores less than this many times the
 * residual is reported with low confidence: the pattern is there, but timing
 * errors and leftover structure can still move the figure.
 */
export const MARGINAL_FIT_RATIO = 3;
/**
 * Lowest value used for the residual score. With the 2 dB spread term in the
 * score this makes about 0.9 dB the smallest contrast 22 blocks can report
 * and 2 dB the smallest for 5 blocks.
 */
const RESIDUAL_SCORE_FLOOR = 1;
/** One direction must out-score the other by this factor before the block order counts as confirmed. */
const ORDER_MARGIN = 0.7;
/**
 * The fit with quiet blocks louder is taken only if it scores this much
 * higher than the expected direction. Between evenly spaced blocks the two
 * differ by noise alone; the small margin makes the outcome the expected
 * direction then, instead of a coin toss. Either way the order is flagged as unconfirmed.
 */
const SWAP_MARGIN = 1.1;
/**
 * With one mark, this much of the plan may follow it before the result says so. A pace 1 % off
 * then shifts the last block by 18 s, past the guard. Hush's prediction is far closer than that
 * for motion, but not for the heating waits of tool changes.
 */
const SINGLE_MARK_SECONDS = 1800;
/** More than this fraction of a condition's frames discarded as outliers is reported. */
const MANY_OUTLIERS_FRACTION = 0.1;
/** More than this fraction of analysed seconds holding clipped samples sets the clipping flag. */
const CLIPPING_FRACTION = 0.01;

export interface ABOptions {
  /** Seconds discarded on both sides of every switch. Default 8. */
  guardSeconds?: number;
  /** Allowed ratio of real to predicted duration. Default 0.9 to 1.15. */
  stretchRange?: [number, number];
  /** Allowed recording time of the print start, seconds. Default: anything that overlaps. */
  offsetRange?: [number, number];
  /** Blocks shorter than this after the guards are ignored. Default 20 s. */
  minBlockSeconds?: number;
  /** Independent block pairs needed for `enoughBlocks`. Default 4. */
  minPairs?: number;
  /** Outlier threshold in dB above the running median. Default 10. */
  outlierDb?: number;
  /** Width of the running median, seconds. Default 61, shortened for plans with short blocks. */
  outlierWindowSeconds?: number;
  /** Room level with the printer idle, dBFS(A). Overrides `trace.backgroundDb`. */
  backgroundDb?: number;
  /** Overrides `trace.agcActive`. */
  agcActive?: boolean | 'unknown';
  /** Default 2. */
  alignmentRatio?: number;
  /** How strongly alignments covering more of the plan are preferred (see align.ts). Default 1; 0 turns it off. */
  coveragePreference?: number;
}

export type ABStatus = 'ok' | 'not-aligned' | 'too-short';
export type Confidence = 'high' | 'low' | 'none';

export type ABReason =
  /** The recording covers too little of the plan to form block pairs. */
  | 'too-short'
  /** No block pattern matching the plan stands out: no measurable difference, or the plan does not fit. */
  | 'not-aligned'
  /** Fewer independent block pairs than `minPairs`. */
  | 'few-blocks'
  /** The 95 % interval includes zero. */
  | 'interval-includes-zero'
  /** The 95 % interval reaches below the audible difference of 1 dB. */
  | 'below-audible'
  /** Quiet blocks are less than 3 dB above the background, so the true difference is larger than measured. */
  | 'near-background'
  | 'clipping'
  /** The browser reported automatic gain control as on. */
  | 'agc-on'
  /** Levels drift back towards each other inside blocks, as automatic gain control would cause. */
  | 'agc-suspected'
  /** The recording fits nearly as well with normal and quiet swapped. */
  | 'order-unconfirmed'
  /** The best fit has the quiet blocks louder than the normal ones. */
  | 'quiet-louder'
  /** More than a tenth of a condition's frames were discarded as outliers. */
  | 'many-outliers'
  /** The block pattern only just stands out from the rest of the recording. */
  | 'marginal-fit'
  /** The moments the owner marked are not in the order, or not at the pace, the plan allows. */
  | 'marks-disagree'
  /** One mark, and a long print after it: a pace a little off the plan's adds up to blocks heard in the wrong place. */
  | 'single-mark'
  /** The phone was moved during the print. What it heard while it moved, and across the move, is left out. */
  | 'phone-moved'
  /** The phone heard a step from its own speaker smaller, or larger, than it was. */
  | 'step-wrong';

export interface ABFlags {
  /** The plan's block pattern was found in the recording. */
  aligned: boolean;
  /** At least `minPairs` independent block pairs went into the estimate. */
  enoughBlocks: boolean;
  /** Quiet blocks are at least 3 dB above the background; 'unknown' when no background level is available. */
  aboveBackground: boolean | 'unknown';
  /** Clipped samples in more than 1 % of the analysed seconds. */
  clipping: boolean;
  /** The fit with normal and quiet swapped is clearly worse. */
  orderConfirmed: boolean;
  agcSuspected: boolean;
  quietLouder: boolean;
}

export interface ABAlignment {
  /** How the plan was placed: by moments the owner marked, by its pattern in the sound, or not at all, because it records switches made by hand. */
  timing: 'marks' | 'sound' | 'hand';
  /** Recording time of the print start, seconds. */
  offsetSeconds: number;
  /** Real over predicted duration. */
  stretch: number;
  /** Mean normal − quiet difference of the placed blocks, dB. Reported even when the fit is rejected. */
  contrastDb: number;
  /** Share of the plan's block pairs that the recording covers, 0..1. */
  coverage: number;
  /** How well the pattern stands out in the sound. Null when the times came from marks. */
  search: ABSearch | null;
}

export interface ABSearch {
  /** Score of the fit (see align.ts). */
  score: number;
  /** Best score the same search reaches once the fitted pattern is subtracted from the trace. */
  residualScore: number;
  /** score / residualScore: how far the fit stands above what the noise alone produces. */
  ratio: number;
  /** Score of the best fit in the opposite direction. */
  oppositeScore: number;
  candidates: number;
}

export interface ABDifference {
  /** Independent (non-overlapping) block pairs. */
  n: number;
  /** Neighbouring pairs the mean is taken over; each inner block is in two of them. */
  adjacentPairs: number;
  /** Mean normal − quiet difference in LAeq, dB. Positive: quiet blocks were quieter. */
  meanDb: number;
  medianDb: number;
  standardDeviationDb: number;
  standardErrorDb: number;
  ci95: [number, number];
}

export interface ABBlock {
  quiet: boolean;
  level: string;
  /** Recording time of the block, seconds, before guards. */
  startSeconds: number;
  endSeconds: number;
  /** LAeq of the frames used, dBFS(A); NaN if the block was not used. */
  leqDb: number;
  usedSeconds: number;
  used: boolean;
}

export interface ABSpectra {
  centresHz: number[];
  /** Long-term third-octave levels of each condition, dBFS unweighted. */
  normalDb: number[];
  quietDb: number[];
  /** normal − quiet per band, dB. */
  reductionDb: number[];
  /** The bands with the largest reduction among those that carry the sound, largest first. */
  top: { centreHz: number; reductionDb: number; normalDbA: number }[];
}

export interface ABBackground {
  db: number;
  /** 'given': supplied by the caller or the recording. 'recording-edges': L90 of the trace before and after the print. */
  source: 'given' | 'recording-edges';
  /** Quiet-block level minus background, dB. */
  quietExcessDb: number;
  /** Levels and difference with the background removed by energy subtraction; null when not reliable. */
  corrected: { normalDb: number; quietDb: number; differenceDb: number } | null;
}

export interface ABResult {
  kind: 'ab';
  status: ABStatus;
  confidence: Confidence;
  reasons: ABReason[];
  flags: ABFlags;
  /** Whether the browser reported automatic gain control as on, as passed in with the trace or the options. */
  agcActive: boolean | 'unknown';
  /** What the phone made of a step of known size, if it was asked. */
  stepTest?: StepTest;
  alignment: ABAlignment | null;
  /** Null unless status is 'ok'. */
  difference: ABDifference | null;
  normal: ConditionStats | null;
  quiet: ConditionStats | null;
  /** normal − quiet for each percentile level, dB. */
  percentileDifference: { l10Db: number; l50Db: number; l90Db: number } | null;
  /** normal − quiet of the pooled LAeq, dB. Differs slightly from the block-pair mean. */
  pooledDifferenceDb: number | null;
  background: ABBackground | null;
  spectra: ABSpectra | null;
  blocks: ABBlock[];
  /** Difference of each neighbouring pair, dB, in time order. */
  pairDifferencesDb: number[];
  /** For each quiet block used: how much louder the normal blocks next to it were, on average, dB. */
  quietDifferences: { level: string; differenceDb: number }[];
  outliers: { thresholdDb: number; windowSeconds: number; discardedSeconds: number };
  settings: Required<Pick<ABOptions, 'guardSeconds' | 'stretchRange' | 'minBlockSeconds' | 'minPairs' | 'outlierDb' | 'alignmentRatio'>>;
}

interface LocatedBlock {
  block: PlanBlock;
  start: number;
  end: number;
  /** Analysis frames wholly inside the guarded interior and inside the recording. */
  from: number;
  to: number;
  /** Interior length in frames, whether or not the recording covers it. */
  nominal: number;
  kept: number;
  leqDb: number;
  used: boolean;
  /** The phone was moved while the frames of this block were heard. */
  moved: boolean;
  /** It was moved after the frames of the block before, and before the frames of this one. */
  movedBefore: boolean;
}

/** Recording time of a moment of the plan. */
type Clock = (planSeconds: number) => number;

function locateBlocks(
  blocks: readonly PlanBlock[],
  clock: Clock,
  series: AnalysisSeries,
  guard: number,
  minBlockSeconds: number,
  moves: readonly PhoneMove[],
): LocatedBlock[] {
  const { dt, values } = series;
  const moved = (from: number, to: number): boolean => moves.some((m) => m.atSeconds < to && m.atSeconds + m.seconds > from);
  // Whatever happened before the first block changes nothing.
  let heardUntil = Infinity;
  const n = values.length;
  const minKept = Math.min(10, minBlockSeconds / 2) / dt;
  return blocks.map((block) => {
    const start = clock(block.start);
    const end = clock(block.end);
    const a = (start + guard) / dt;
    const b = (end - guard) / dt;
    const nominal = Math.max(0, Math.floor(b + 1e-9) - Math.ceil(a - 1e-9));
    const from = Math.min(n, Math.max(0, Math.ceil(a - 1e-9)));
    const to = Math.min(n, Math.max(from, Math.floor(b + 1e-9)));
    const keptValues: number[] = [];
    for (let i = from; i < to; i++) {
      const v = values[i]!;
      if (v === v) keptValues.push(v);
    }
    const movedInside = moved(start + guard, end - guard);
    // A phone that was moved hears another level, whatever the printer does: such a block is about two places.
    const used = nominal * dt >= minBlockSeconds && keptValues.length >= 0.5 * nominal && keptValues.length >= minKept && !movedInside;
    const movedBefore = moved(heardUntil, start + guard);
    heardUntil = end - guard;
    return { block, start, end, from, to, nominal, kept: keptValues.length, leqDb: used ? leq(keptValues) : NaN, used, moved: movedInside, movedBefore };
  });
}

/** Level differences of neighbouring normal/quiet blocks that both have data. */
function pairUp(located: readonly LocatedBlock[]): { pairDifferences: number[]; quietDifferences: ABResult['quietDifferences']; independent: number; coverage: number } {
  const pairDifferences: number[] = [];
  const beside = new Map<LocatedBlock, number[]>();
  let independent = 0;
  let run = 0;
  let possible = 0;
  for (let j = 0; j < located.length; j++) {
    const current = located[j]!;
    const previous = j > 0 ? located[j - 1]! : null;
    if (previous && previous.block.quiet !== current.block.quiet) possible++;
    const linked = previous !== null && previous.used && current.used && !current.movedBefore && previous.block.quiet !== current.block.quiet;
    if (linked) {
      const [quiet, normal] = current.block.quiet ? [current, previous!] : [previous!, current];
      const difference = normal.leqDb - quiet.leqDb;
      pairDifferences.push(difference);
      beside.set(quiet, [...(beside.get(quiet) ?? []), difference]);
      run++;
    } else {
      independent += Math.floor(run / 2);
      run = current.used ? 1 : 0;
    }
  }
  independent += Math.floor(run / 2);
  const quietDifferences = [...beside].map(([{ block }, differences]) => ({ level: block.level, differenceDb: mean(differences) }));
  return { pairDifferences, quietDifferences, independent, coverage: possible > 0 ? pairDifferences.length / possible : 0 };
}

/** Subtracts the fitted square wave: +Δ/2 in normal blocks, −Δ/2 in quiet ones. */
function removePattern(series: AnalysisSeries, blocks: readonly PlanBlock[], fit: AlignFit, contrastDb: number): AnalysisSeries {
  const values = Float64Array.from(series.values);
  const half = contrastDb / 2;
  let j = 0;
  for (let i = 0; i < values.length; i++) {
    const p = ((i + 0.5) * series.dt - fit.offsetSeconds) / fit.stretch;
    while (j < blocks.length && blocks[j]!.end <= p) j++;
    const block = blocks[j];
    if (!block || p < block.start) continue;
    values[i] = values[i]! - (block.quiet ? -half : half);
  }
  return { dt: series.dt, values };
}

/**
 * Do levels creep back towards each other inside blocks? With automatic gain
 * control the level right after a switch to quiet is low and then rises as
 * the gain recovers, and the reverse in normal blocks. Compared: the mean of
 * the last third of each block minus the mean of its first third.
 */
function agcConvergence(located: readonly LocatedBlock[], series: AnalysisSeries, differenceDb: number): boolean {
  const drift: { quiet: number[]; normal: number[] } = { quiet: [], normal: [] };
  for (const b of located) {
    if (!b.used || (b.to - b.from) * series.dt < 30) continue;
    const third = Math.floor((b.to - b.from) / 3);
    const early = mean(series.values.subarray(b.from, b.from + third));
    const late = mean(series.values.subarray(b.to - third, b.to));
    if (early === early && late === late) (b.block.quiet ? drift.quiet : drift.normal).push(late - early);
  }
  if (drift.quiet.length < 3 || drift.normal.length < 3) return false;
  const direction = differenceDb >= 0 ? 1 : -1;
  const convergence = direction * (mean(drift.quiet) - mean(drift.normal));
  const se = Math.sqrt(
    Math.pow(standardDeviation(drift.quiet), 2) / drift.quiet.length +
      Math.pow(standardDeviation(drift.normal), 2) / drift.normal.length,
  );
  return convergence >= Math.max(1, 0.3 * Math.abs(differenceDb)) && convergence >= 3 * se;
}

function emptyResult(
  status: ABStatus,
  reason: ABReason,
  settings: ABResult['settings'],
  screen: OutlierScreen,
  dt: number,
  agcActive: boolean | 'unknown',
  alignment: ABAlignment | null = null,
): ABResult {
  return {
    kind: 'ab',
    status,
    confidence: 'none',
    reasons: [reason],
    flags: {
      aligned: false,
      enoughBlocks: false,
      aboveBackground: 'unknown',
      clipping: false,
      orderConfirmed: false,
      agcSuspected: false,
      quietLouder: false,
    },
    agcActive,
    alignment,
    difference: null,
    normal: null,
    quiet: null,
    percentileDifference: null,
    pooledDifferenceDb: null,
    background: null,
    spectra: null,
    blocks: [],
    pairDifferencesDb: [],
    quietDifferences: [],
    outliers: { thresholdDb: screen.thresholdDb, windowSeconds: screen.windowSeconds, discardedSeconds: screen.discarded * dt },
    settings,
  };
}

/** How many bands `ABSpectra.top` lists. */
const TOP_BANDS = 3;
/** Bands more than this far below the loudest A-weighted band of the normal spectrum do not carry the sound. */
const RELEVANT_BAND_RANGE_DB = 20;

export function buildSpectra(centresHz: number[], normal: Float32Array, quiet: Float32Array): ABSpectra {
  const reduction: number[] = [];
  const normalA: number[] = [];
  let loudest = -Infinity;
  for (let i = 0; i < centresHz.length; i++) {
    reduction.push(normal[i]! - quiet[i]!);
    const a = normal[i]! + aWeightingDb(centresHz[i]!);
    normalA.push(a);
    if (a > loudest) loudest = a;
  }
  const top = centresHz
    .map((centreHz, i) => ({ centreHz, reductionDb: reduction[i]!, normalDbA: normalA[i]! }))
    .filter((b) => b.reductionDb === b.reductionDb && b.normalDbA >= loudest - RELEVANT_BAND_RANGE_DB)
    .sort((a, b) => b.reductionDb - a.reductionDb)
    .slice(0, TOP_BANDS);
  return { centresHz: [...centresHz], normalDb: Array.from(normal), quietDb: Array.from(quiet), reductionDb: reduction, top };
}

/** Plans whose shortest block is at least this long are analysed with the defaults. */
const SHORT_BLOCK_SECONDS = 6 * DEFAULT_GUARD_SECONDS;
/** Below this the guard no longer covers the timing error of a good fit at 125 ms frames. */
const MIN_SCALED_GUARD_SECONDS = 1.5;

/**
 * Settings for a plan. Hush's A/B prints use blocks of 50 s or more and get
 * the defaults. A plan with shorter blocks (a demo, the end-to-end test of
 * the meter page) would lose most of every block to the 8 s guards and the
 * 20 s minimum, so both are scaled to its shortest block instead.
 */
export function abOptionsForPlan(plan: PlanTimeline): ABOptions {
  let shortest = Infinity;
  for (const b of planBlocks(plan)) shortest = Math.min(shortest, b.end - b.start);
  if (plan.switchedByHand) return { guardSeconds: 0, minBlockSeconds: Math.min(DEFAULT_MIN_BLOCK_SECONDS, shortest / 2) };
  if (!(shortest < SHORT_BLOCK_SECONDS)) return {};
  return {
    guardSeconds: Math.max(MIN_SCALED_GUARD_SECONDS, shortest / 6),
    minBlockSeconds: Math.max(2 * MIN_SCALED_GUARD_SECONDS, Math.min(DEFAULT_MIN_BLOCK_SECONDS, shortest / 2)),
  };
}

/**
 * Compares the normal and quiet blocks of one recording of an A/B test print.
 * Never throws on poor data: the outcome is in `status`, `confidence` and `reasons`.
 */
export function analyzeAB(trace: LevelTrace, plan: PlanTimeline, options: ABOptions = {}): ABResult {
  const settings: ABResult['settings'] = {
    guardSeconds: options.guardSeconds ?? DEFAULT_GUARD_SECONDS,
    stretchRange: options.stretchRange ?? DEFAULT_STRETCH_RANGE,
    minBlockSeconds: options.minBlockSeconds ?? DEFAULT_MIN_BLOCK_SECONDS,
    minPairs: options.minPairs ?? DEFAULT_MIN_PAIRS,
    outlierDb: options.outlierDb ?? DEFAULT_OUTLIER_DB,
    alignmentRatio: options.alignmentRatio ?? DEFAULT_ALIGNMENT_RATIO,
  };
  const guard = settings.guardSeconds;
  const agcActive = options.agcActive ?? trace.agcActive ?? 'unknown';
  const moves = trace.moves ?? [];
  const blocks = planBlocks(plan);
  const raw = toAnalysisSeries(trace);
  const dt = raw.dt;

  // The running median must hold a majority of a block's own frames once the
  // guard is passed, or a short loud block would be flagged as one long outlier.
  let shortest = Infinity;
  for (const b of blocks) shortest = Math.min(shortest, b.end - b.start);
  const window = Math.min(options.outlierWindowSeconds ?? DEFAULT_OUTLIER_WINDOW_SECONDS, settings.stretchRange[0] * shortest);
  const screen = flagOutliers(raw, settings.outlierDb, window);
  const clean = applyMask(raw, screen.mask);

  const lineUp = trace.sync && trace.sync.length > 0 ? byMarks(trace.sync) : bySound();
  if ('failed' in lineUp) {
    if (moves.length > 0 && lineUp.failed.status === 'too-short') lineUp.failed.reasons.push('phone-moved');
    if (bendsLevels(trace.stepTest)) lineUp.failed.reasons.push('step-wrong');
    return { ...lineUp.failed, stepTest: trace.stepTest };
  }
  const { alignment, located, pairDifferences, quietDifferences, independent, orderConfirmed } = lineUp;

  interface LineUp {
    alignment: ABAlignment;
    located: LocatedBlock[];
    pairDifferences: number[];
    quietDifferences: ABResult['quietDifferences'];
    independent: number;
    orderConfirmed: boolean;
    /** Whether the sound fits with the quiet blocks louder. Null when the times came from marks. */
    swapped: boolean | null;
  }

  function byMarks(marks: readonly SyncPoint[]): LineUp | { failed: ABResult } {
    const clock = clockFromMarks(marks, settings.stretchRange)?.recordingAt;
    if (!clock) return { failed: emptyResult('not-aligned', 'marks-disagree', settings, screen, dt, agcActive) };
    const located = locateBlocks(blocks, clock, clean, guard, settings.minBlockSeconds, moves);
    const paired = pairUp(located);
    const from = blocks[0]?.start ?? 0;
    const to = blocks[blocks.length - 1]?.end ?? plan.totalSeconds;
    const alignment: ABAlignment = {
      timing: plan.switchedByHand ? 'hand' : 'marks',
      offsetSeconds: clock(0),
      stretch: to > from ? (clock(to) - clock(from)) / (to - from) : 1,
      contrastDb: paired.pairDifferences.length > 0 ? mean(paired.pairDifferences) : NaN,
      coverage: paired.coverage,
      search: null,
    };
    if (paired.independent < 2 || paired.pairDifferences.length < 2) {
      return { failed: emptyResult('too-short', 'too-short', settings, screen, dt, agcActive, alignment) };
    }
    return { alignment, located, pairDifferences: paired.pairDifferences, quietDifferences: paired.quietDifferences, independent: paired.independent, orderConfirmed: true, swapped: null };
  }

  function bySound(): LineUp | { failed: ABResult } {
    const params: AlignParams = {
      guardSeconds: guard,
      stretchRange: settings.stretchRange,
      offsetRange: options.offsetRange,
      minBlockSeconds: settings.minBlockSeconds,
      coveragePreference: options.coveragePreference,
    };
    const search = searchAlignment(clean, blocks, params);
    const positiveScore = search.positive ? search.positive.score : 0;
    const negativeScore = search.negative ? -search.negative.score : 0;
    if (!(positiveScore > 0) && !(negativeScore > 0)) {
      return { failed: emptyResult('too-short', 'too-short', settings, screen, dt, agcActive) };
    }

    const swapped = negativeScore > SWAP_MARGIN * positiveScore;
    const fit = (swapped ? search.negative : search.positive)!;
    const fitScore = swapped ? negativeScore : positiveScore;
    const oppositeScore = swapped ? positiveScore : negativeScore;

    const located = locateBlocks(blocks, (p) => fit.offsetSeconds + fit.stretch * p, clean, guard, settings.minBlockSeconds, moves);
    const { pairDifferences, quietDifferences, independent, coverage } = pairUp(located);

    // The pattern removed is the median pair difference, not the mean: one pair
    // that straddles the start of the print can carry a 20 dB step, and
    // subtracting a share of that from every block would plant a pattern in the
    // residual that was never in the recording.
    const typicalDifference = pairDifferences.length > 0 ? median(pairDifferences) : fit.contrastDb;
    const residualSearch = searchAlignment(removePattern(clean, blocks, fit, typicalDifference), blocks, params);
    // Floored so that a residual with no scoreable pattern at all cannot turn a negligible fit into a large ratio.
    const residualScore = Math.max(
      RESIDUAL_SCORE_FLOOR,
      residualSearch.positive ? residualSearch.positive.score : 0,
      residualSearch.negative ? -residualSearch.negative.score : 0,
    );
    const ratio = fitScore / residualScore;

    const alignment: ABAlignment = {
      timing: 'sound',
      offsetSeconds: fit.offsetSeconds,
      stretch: fit.stretch,
      contrastDb: fit.contrastDb,
      coverage,
      search: { score: fitScore, residualScore, ratio, oppositeScore, candidates: search.candidates + residualSearch.candidates },
    };

    if (independent < 2 || pairDifferences.length < 2) {
      return { failed: emptyResult('too-short', 'too-short', settings, screen, dt, agcActive, alignment) };
    }
    if (!(ratio >= settings.alignmentRatio)) {
      const rejected = emptyResult('not-aligned', 'not-aligned', settings, screen, dt, agcActive, alignment);
      // Gain control leaves a pattern in step with the plan but not shaped like clean blocks; say so rather than "no difference".
      if (agcConvergence(located, clean, typicalDifference)) {
        rejected.reasons.push('agc-suspected');
        rejected.flags.agcSuspected = true;
      }
      return { failed: rejected };
    }
    return { alignment, located, pairDifferences, quietDifferences, independent, orderConfirmed: oppositeScore < ORDER_MARGIN * fitScore, swapped };
  }

  // Adjacent pairs share a block, so they are not independent samples. The
  // mean is taken over all of them, because that cancels a linear drift
  // exactly (each inner block appears once as the earlier and once as the
  // later member). The standard error uses the number of non-overlapping
  // pairs, which for block noise that is independent from block to block
  // gives the true variance of that mean, and is conservative under drift.
  const interval = meanInterval(pairDifferences, independent);
  const difference: ABDifference = {
    n: independent,
    adjacentPairs: pairDifferences.length,
    meanDb: interval.mean,
    medianDb: median(pairDifferences),
    standardDeviationDb: interval.standardDeviation,
    standardErrorDb: interval.standardError,
    ci95: interval.ci95,
  };

  const useNormal = new Uint8Array(raw.values.length);
  const useQuiet = new Uint8Array(raw.values.length);
  let normalBlocks = 0;
  let quietBlocks = 0;
  for (const b of located) {
    if (!b.used) continue;
    (b.block.quiet ? useQuiet : useNormal).fill(1, b.from, b.to);
    if (b.block.quiet) quietBlocks++;
    else normalBlocks++;
  }
  const impulses = traceImpulses(trace);
  const normal = conditionStats(trace, raw, screen, useNormal, normalBlocks, impulses);
  const quiet = conditionStats(trace, raw, screen, useQuiet, quietBlocks, impulses);

  let background: ABBackground | null = null;
  const givenBackground = options.backgroundDb ?? trace.backgroundDb;
  let backgroundDb: number | null = null;
  let backgroundSource: ABBackground['source'] = 'given';
  if (givenBackground !== undefined && Number.isFinite(givenBackground)) {
    backgroundDb = givenBackground;
  } else {
    const planEnd = Math.max(plan.totalSeconds, blocks[blocks.length - 1]!.end);
    const before = Math.floor((alignment.offsetSeconds - 10) / dt);
    const after = Math.ceil((alignment.offsetSeconds + alignment.stretch * planEnd + 10) / dt);
    const edge: number[] = [];
    for (let i = 0; i < clean.values.length; i++) {
      if (i >= before && i < after) continue;
      const v = clean.values[i]!;
      if (v === v) edge.push(v);
    }
    if (edge.length * dt >= 20) {
      backgroundDb = percentileLevel(edge, 90);
      backgroundSource = 'recording-edges';
    }
  }
  if (backgroundDb !== null) {
    // Whichever condition is quieter is the one the background can mask.
    const lower = Math.min(normal.leqDb, quiet.leqDb);
    const n = subtractBackground(normal.leqDb, backgroundDb);
    const q = subtractBackground(quiet.leqDb, backgroundDb);
    background = {
      db: backgroundDb,
      source: backgroundSource,
      quietExcessDb: lower - backgroundDb,
      corrected:
        n.db !== null && q.db !== null ? { normalDb: n.db, quietDb: q.db, differenceDb: n.db - q.db } : null,
    };
  }
  const aboveBackground: boolean | 'unknown' = background ? background.quietExcessDb >= MIN_BACKGROUND_EXCESS_DB : 'unknown';

  let clippedUsed = 0;
  for (const second of trace.clippedSeconds ?? []) {
    const i = Math.floor(second / dt);
    if (useNormal[i] || useQuiet[i]) clippedUsed++;
  }
  const usedSeconds = normal.seconds + normal.discardedSeconds + quiet.seconds + quiet.discardedSeconds;
  const clipping = usedSeconds > 0 && clippedUsed / usedSeconds > CLIPPING_FRACTION;

  const agcSuspected = agcConvergence(located, clean, difference.meanDb);
  const enoughBlocks = independent >= settings.minPairs;
  // With marked times a mean just below zero is noise, not a finding; only an interval wholly below zero is.
  const quietLouder = lineUp.swapped ?? difference.ci95[1] < 0;
  const magnitudeLow = quietLouder ? -difference.ci95[1] : difference.ci95[0];

  const reasons: ABReason[] = [];
  if (quietLouder) reasons.push('quiet-louder');
  if (!enoughBlocks) reasons.push('few-blocks');
  if (!(magnitudeLow > 0)) reasons.push('interval-includes-zero');
  else if (!(magnitudeLow >= AUDIBLE_DIFFERENCE_DB)) reasons.push('below-audible');
  if (!orderConfirmed) reasons.push('order-unconfirmed');
  if (alignment.search && alignment.search.ratio < MARGINAL_FIT_RATIO) reasons.push('marginal-fit');
  const marks = trace.sync ?? [];
  if (marks.length === 1 && plan.totalSeconds - marks[0]!.planSeconds > SINGLE_MARK_SECONDS) reasons.push('single-mark');
  if (aboveBackground === false) reasons.push('near-background');
  if (clipping) reasons.push('clipping');
  if (agcActive === true) reasons.push('agc-on');
  if (agcSuspected) reasons.push('agc-suspected');
  if (bendsLevels(trace.stepTest)) reasons.push('step-wrong');
  const discardedShare = (c: ConditionStats) => c.discardedSeconds / Math.max(dt, c.seconds + c.discardedSeconds);
  if (located.some((b) => b.moved || b.movedBefore)) reasons.push('phone-moved');
  if (Math.max(discardedShare(normal), discardedShare(quiet)) > MANY_OUTLIERS_FRACTION) reasons.push('many-outliers');

  const normalSpectrum = conditionSpectrum(trace, raw, screen, useNormal);
  const quietSpectrum = conditionSpectrum(trace, raw, screen, useQuiet);

  return {
    kind: 'ab',
    status: 'ok',
    confidence: reasons.length === 0 ? 'high' : 'low',
    reasons,
    flags: { aligned: true, enoughBlocks, aboveBackground, clipping, orderConfirmed, agcSuspected, quietLouder },
    agcActive,
    stepTest: trace.stepTest,
    alignment,
    difference,
    normal,
    quiet,
    percentileDifference: {
      l10Db: normal.l10Db - quiet.l10Db,
      l50Db: normal.l50Db - quiet.l50Db,
      l90Db: normal.l90Db - quiet.l90Db,
    },
    pooledDifferenceDb: normal.leqDb - quiet.leqDb,
    background,
    spectra:
      trace.bands && normalSpectrum && quietSpectrum
        ? buildSpectra(trace.bands.centresHz, normalSpectrum, quietSpectrum)
        : null,
    blocks: located.map((b) => ({
      quiet: b.block.quiet,
      level: b.block.level,
      startSeconds: b.start,
      endSeconds: b.end,
      leqDb: b.leqDb,
      usedSeconds: b.used ? b.kept * dt : 0,
      used: b.used,
    })),
    pairDifferencesDb: pairDifferences,
    quietDifferences,
    outliers: { thresholdDb: screen.thresholdDb, windowSeconds: screen.windowSeconds, discardedSeconds: screen.discarded * dt },
    settings,
  };
}
