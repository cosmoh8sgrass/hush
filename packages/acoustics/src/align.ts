/**
 * Lining a level trace up with the plan.
 *
 * Model: plan time p (seconds from print start) happens at recording time
 * t = offset + stretch · p. The two unknowns are found by maximising a
 * contrast score between the blocks the shifted plan calls normal and the
 * ones it calls quiet.
 *
 * Score. For a candidate (offset, stretch) every block gets the mean level of
 * its frames, leaving out a guard interval at both ends. Each neighbouring
 * normal/quiet pair gives a difference d = normal − quiet. The score is
 *
 *   mean(d) · √n / √(var(d) + σ0²)
 *
 * a t statistic with σ0 = 2 dB added to the spread. Compared with the plain
 * mean difference it rewards covering more of the plan (√n) and it is not
 * fooled by one huge difference, such as the step from a silent room to a
 * running printer at the start of the print, because that inflates var(d).
 * σ0 is there because a variance estimated from three or four pairs is
 * unreliable: without it, a few blocks that happen to agree score higher
 * than the true alignment of the whole plan, and among thousands of
 * candidates some always do. 2 dB is roughly how much block levels differ
 * from one another on their own when layers print different things.
 *
 * Search. Coarse: a grid over offset and stretch whose steps are sized so
 * that the nearest grid point puts every block edge within the guard
 * interval of its true position, which means the nearest grid point loses
 * nothing. Long plans are searched window by window (40 blocks at a time) to
 * keep the cost from growing with the cube of the print length, and the
 * winners are re-scored against the whole plan. Fine: around the winner, with
 * a 2 s guard so that the switches themselves pin the timing down, in three
 * passes of shrinking step. The fine stage maximises mean(d) · √n without the
 * variance term: when block levels scatter, a slightly wrong alignment blends
 * neighbouring blocks, which lowers var(d) almost as fast as it lowers
 * mean(d) and leaves the t statistic nearly flat, whereas mean(d) falls off
 * on both sides of the true timing.
 */

import type { PlanBlock } from './plan.js';

/** Spread added to the score's denominator, dB (σ0 above). */
export const SCORE_SIGMA_FLOOR_DB = 2;
/** A candidate alignment needs at least this many normal/quiet pairs with data. */
export const MIN_SEARCH_PAIRS = 3;
/**
 * What lies before the first block and after the last one is not the plan's
 * to describe: usually a silent printer, far below either condition. A fit
 * that lets its last quiet block run on into that silence is rewarded with a
 * larger contrast. So the outer quarter of the first and the last block, up to
 * this many seconds, is left out of the search.
 */
const OUTER_TRIM_FRACTION = 0.25;
const OUTER_TRIM_MAX_SECONDS = 30;

/** Default exponent of the coverage factor; see the notes on the score. */
export const DEFAULT_COVERAGE_PREFERENCE = 1;
/** Blocks per search window. */
const WINDOW_BLOCKS = 40;
/** Guard used by the fine stage, seconds. */
const FINE_GUARD_SECONDS = 2;
/** Upper limit on block-mean evaluations in the coarse stage before its grid is coarsened. */
const COARSE_BUDGET = 60e6;

export interface AlignSeries {
  /** Seconds per value. */
  dt: number;
  /** Level in dB per analysis frame; NaN where there is no usable data. */
  values: Float64Array;
}

export interface AlignParams {
  guardSeconds: number;
  stretchRange: [number, number];
  /** Allowed offsets in seconds; default: any offset that leaves the plan overlapping the recording. */
  offsetRange?: [number, number];
  /** A block shorter than this after the guards are removed is not used. */
  minBlockSeconds: number;
  /**
   * Exponent c in the factor (pairs with data / pairs in the plan)^c applied
   * to the score. 0 turns the preference for fuller coverage off. Default 1.
   */
  coveragePreference?: number;
}

export interface AlignFit {
  offsetSeconds: number;
  stretch: number;
  /** The score defined at the top of this file; negative when quiet blocks are louder. */
  score: number;
  /** Neighbouring normal/quiet pairs that had data. */
  pairs: number;
  /** Mean normal − quiet difference over those pairs, from mean dB levels. */
  contrastDb: number;
}

export interface AlignSearch {
  /** Best fit with normal louder than quiet, or null if no candidate had enough pairs. */
  positive: AlignFit | null;
  /** Best fit with quiet louder than normal. */
  negative: AlignFit | null;
  /** Number of candidate alignments scored. */
  candidates: number;
}

/** Block means under any candidate alignment in constant time, from running sums. */
export class BlockScorer {
  readonly dt: number;
  readonly frames: number;
  private readonly sum: Float64Array;
  private readonly count: Float64Array;
  private readonly starts: Float64Array;
  private readonly ends: Float64Array;
  private readonly quiet: Uint8Array;
  private readonly minFrames: number;
  private readonly minKept: number;
  private readonly leadTrim: number;
  private readonly tailTrim: number;
  readonly blockCount: number;
  private readonly coveragePreference: number;
  private readonly planPairs: number;
  /** Pairs and mean difference of the most recent `score` call. */
  pairs = 0;
  contrastDb = 0;
  private mark: Uint8Array | null = null;

  constructor(series: AlignSeries, blocks: readonly PlanBlock[], minBlockSeconds: number, coveragePreference = DEFAULT_COVERAGE_PREFERENCE) {
    this.coveragePreference = coveragePreference;
    let planPairs = 0;
    for (let j = 1; j < blocks.length; j++) if (blocks[j]!.quiet !== blocks[j - 1]!.quiet) planPairs++;
    this.planPairs = Math.max(1, planPairs);
    const n = series.values.length;
    this.dt = series.dt;
    this.frames = n;
    this.sum = new Float64Array(n + 1);
    this.count = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) {
      const v = series.values[i]!;
      const ok = v === v;
      this.sum[i + 1] = this.sum[i]! + (ok ? v : 0);
      this.count[i + 1] = this.count[i]! + (ok ? 1 : 0);
    }
    this.blockCount = blocks.length;
    this.starts = Float64Array.from(blocks, (b) => b.start);
    this.ends = Float64Array.from(blocks, (b) => b.end);
    this.quiet = Uint8Array.from(blocks, (b) => (b.quiet ? 1 : 0));
    const trim = (block: PlanBlock | undefined) => (block ? Math.min(OUTER_TRIM_FRACTION * (block.end - block.start), OUTER_TRIM_MAX_SECONDS) : 0);
    this.leadTrim = trim(blocks[0]);
    this.tailTrim = trim(blocks[blocks.length - 1]);
    this.minFrames = minBlockSeconds / series.dt;
    this.minKept = Math.min(10, minBlockSeconds / 2) / series.dt;
  }

  /** Which blocks have enough of themselves in the recording under this alignment. */
  usableBlocks(offset: number, stretch: number, guard: number): Uint8Array {
    const mask = new Uint8Array(this.blockCount);
    this.mark = mask;
    this.score(offset, stretch, guard, 0, this.blockCount, false);
    this.mark = null;
    return mask;
  }

  planStart(block: number): number {
    return this.starts[block]!;
  }

  planEnd(block: number): number {
    return this.ends[block]!;
  }

  /**
   * Score of blocks `from..to−1` under t = offset + stretch · p. `sign` is +1
   * to look for normal louder than quiet, −1 for the reverse. With `exact`
   * false, block edges are rounded to whole frames, which is twice as fast
   * and harmless while the guard is several frames wide.
   *
   * `only` pins the set of blocks: a block outside it is never used, and one
   * inside it is used whenever it has the minimum of data. Without it, a block
   * cut off by the start or end of the recording counts only once half of it
   * is there, and a search that is rewarded for more pairs will slide the
   * whole fit by several seconds to get such a block over that line.
   */
  score(offset: number, stretch: number, guard: number, from: number, to: number, exact: boolean, only?: Uint8Array): number {
    const { sum, count, starts, ends, quiet, frames } = this;
    const inv = 1 / this.dt;
    let prevValid = false;
    let prevMean = 0;
    let prevQuiet = 0;
    let n = 0;
    let total = 0;
    let totalSq = 0;
    for (let j = from; j < to; j++) {
      let a = (offset + stretch * starts[j]! + guard + (j === 0 ? this.leadTrim : 0)) * inv;
      let b = (offset + stretch * ends[j]! - guard - (j === this.blockCount - 1 ? this.tailTrim : 0)) * inv;
      const span = b - a;
      let valid = false;
      let m = 0;
      if ((only ? only[j] === 1 : span >= this.minFrames) && b > a && b > 0 && a < frames) {
        if (a < 0) a = 0;
        if (b > frames) b = frames;
        let kept: number;
        let s: number;
        if (exact) {
          const ia = Math.floor(a);
          const ib = Math.floor(b);
          const fa = a - ia;
          const fb = b - ib;
          const ia1 = ia < frames ? ia + 1 : ia;
          const ib1 = ib < frames ? ib + 1 : ib;
          kept = count[ib]! + fb * (count[ib1]! - count[ib]!) - (count[ia]! + fa * (count[ia1]! - count[ia]!));
          s = sum[ib]! + fb * (sum[ib1]! - sum[ib]!) - (sum[ia]! + fa * (sum[ia1]! - sum[ia]!));
        } else {
          const ia = Math.round(a);
          const ib = Math.round(b);
          kept = count[ib]! - count[ia]!;
          s = sum[ib]! - sum[ia]!;
        }
        if ((only || kept >= 0.5 * span) && kept >= this.minKept) {
          m = s / kept;
          valid = true;
        }
      }
      if (this.mark) this.mark[j] = valid ? 1 : 0;
      if (valid && prevValid && quiet[j] !== prevQuiet) {
        const d = quiet[j] === 1 ? prevMean - m : m - prevMean;
        n++;
        total += d;
        totalSq += d * d;
      }
      prevValid = valid;
      prevMean = m;
      prevQuiet = quiet[j]!;
    }
    this.pairs = n;
    this.contrastDb = n > 0 ? total / n : 0;
    if (n < MIN_SEARCH_PAIRS) return 0;
    const mean = total / n;
    const variance = Math.max(0, (totalSq - n * mean * mean) / (n - 1));
    const t = (mean * Math.sqrt(n)) / Math.sqrt(variance + SCORE_SIGMA_FLOOR_DB * SCORE_SIGMA_FLOOR_DB);
    return this.coveragePreference === 0 ? t : t * Math.pow(Math.min(1, n / this.planPairs), this.coveragePreference);
  }
}

interface Window {
  from: number;
  to: number;
}

function tileWindows(blockCount: number): Window[] {
  const windows: Window[] = [];
  for (let from = 0; from < blockCount; from += WINDOW_BLOCKS) {
    windows.push({ from, to: Math.min(blockCount, from + WINDOW_BLOCKS) });
  }
  // A short tail window has too few pairs to align on its own.
  if (windows.length > 1 && windows[windows.length - 1]!.to - windows[windows.length - 1]!.from < 8) {
    const tail = windows.pop()!;
    windows[windows.length - 1]!.to = tail.to;
  }
  return windows;
}

interface Anchor {
  /** Recording time of the plan time `pivot`. */
  tc: number;
  pivot: number;
  stretch: number;
  score: number;
  /** Stretch uncertainty left by the grid this anchor came from. */
  stretchStep: number;
}

/** Finds the best alignment in both directions. */
export function searchAlignment(series: AlignSeries, blocks: readonly PlanBlock[], params: AlignParams): AlignSearch {
  const scorer = new BlockScorer(series, blocks, params.minBlockSeconds, params.coveragePreference);
  const duration = series.values.length * series.dt;
  const [sMin, sMax] = params.stretchRange;
  const guard = params.guardSeconds;
  const blockCount = blocks.length;
  if (blockCount < MIN_SEARCH_PAIRS + 1 || duration <= 0) return { positive: null, negative: null, candidates: 0 };

  const planStart = scorer.planStart(0);
  const planEnd = scorer.planEnd(blockCount - 1);
  const windows = tileWindows(blockCount);

  let tolerance = Math.max(guard, series.dt);
  let estimate = 0;
  for (const w of windows) {
    const span = scorer.planEnd(w.to - 1) - scorer.planStart(w.from);
    const stretches = Math.ceil(((sMax - sMin) * span) / tolerance) + 1;
    const offsets = Math.ceil((duration + sMax * span) / tolerance) + 1;
    estimate += stretches * offsets * (w.to - w.from);
  }
  // Both grid steps scale with the tolerance, so the cost falls with its square.
  if (estimate > COARSE_BUDGET) tolerance *= Math.sqrt(estimate / COARSE_BUDGET);

  let candidates = 0;
  const anchorsPositive: Anchor[] = [];
  const anchorsNegative: Anchor[] = [];
  for (const w of windows) {
    const p0 = scorer.planStart(w.from);
    const p1 = scorer.planEnd(w.to - 1);
    const pivot = (p0 + p1) / 2;
    const span = p1 - p0;
    const stretchStep = tolerance / span;
    const stretchCount = Math.max(1, Math.ceil((sMax - sMin) / stretchStep) + 1);
    let best: Anchor | null = null;
    let worst: Anchor | null = null;
    for (let si = 0; si < stretchCount; si++) {
      const stretch = stretchCount === 1 ? (sMin + sMax) / 2 : sMin + ((sMax - sMin) * si) / (stretchCount - 1);
      let tcMin = (-stretch * span) / 2;
      let tcMax = duration + (stretch * span) / 2;
      if (params.offsetRange) {
        tcMin = Math.max(tcMin, params.offsetRange[0] + stretch * pivot);
        tcMax = Math.min(tcMax, params.offsetRange[1] + stretch * pivot);
      }
      for (let tc = tcMin; tc <= tcMax; tc += tolerance) {
        const score = scorer.score(tc - stretch * pivot, stretch, guard, w.from, w.to, false);
        candidates++;
        if (score > 0 && (!best || score > best.score)) best = { tc, pivot, stretch, score, stretchStep };
        if (score < 0 && (!worst || score < worst.score)) worst = { tc, pivot, stretch, score, stretchStep };
      }
    }
    if (best) anchorsPositive.push(best);
    if (worst) anchorsNegative.push(worst);
  }

  const planSpan = planEnd - planStart;
  const planPivot = (planStart + planEnd) / 2;

  /** Re-scores a window's winner against the whole plan, letting the stretch move within the window's grid step. */
  const widen = (anchor: Anchor, sign: 1 | -1): Anchor => {
    if (windows.length === 1) return anchor;
    const step = tolerance / planSpan;
    let best: Anchor | null = null;
    for (let stretch = Math.max(sMin, anchor.stretch - anchor.stretchStep); stretch <= Math.min(sMax, anchor.stretch + anchor.stretchStep); stretch += step) {
      for (let shift = -tolerance; shift <= tolerance; shift += tolerance / 2) {
        const offset = anchor.tc + shift - stretch * anchor.pivot;
        const score = sign * scorer.score(offset, stretch, guard, 0, blockCount, false);
        candidates++;
        if (!best || score > best.score) {
          best = { tc: offset + stretch * planPivot, pivot: planPivot, stretch, score, stretchStep: step };
        }
      }
    }
    return best ?? anchor;
  };

  /** Fine stage: shrinking grid around the anchor with a short guard and sub-frame block edges. */
  const refine = (anchor: Anchor, sign: 1 | -1): AlignFit => {
    const fineGuard = Math.min(guard, FINE_GUARD_SECONDS);
    // Everything is expressed around the plan's midpoint so that offset and stretch errors do not trade against each other.
    let tc = anchor.tc + anchor.stretch * (planPivot - anchor.pivot);
    let stretch = anchor.stretch;
    // The coarse score is flat wherever every edge is inside the guard, and the
    // coarse winner is simply the first point of that plateau the grid met. Worse,
    // the coarse score rewards covering more of the plan, so when the recording
    // cuts a block short the winner can sit several grid steps away, tilted to
    // pull that block in. The first pass therefore spans four coarse steps each
    // way, and the block set is pinned so that reward is gone.
    let stepT = tolerance / 2;
    let stepS = Math.max(anchor.stretchStep, tolerance / planSpan) / 2;
    const pinned = scorer.usableBlocks(tc - stretch * planPivot, stretch, guard);
    for (let pass = 0; pass < 3; pass++) {
      let bestScore = -Infinity;
      const tried: { tc: number; stretch: number; score: number }[] = [];
      for (let i = -8; i <= 8; i++) {
        const s = stretch + i * stepS;
        if (s < sMin || s > sMax) continue;
        for (let j = -8; j <= 8; j++) {
          const t = tc + j * stepT;
          const offset = t - s * planPivot;
          if (params.offsetRange && (offset < params.offsetRange[0] || offset > params.offsetRange[1])) continue;
          scorer.score(offset, s, fineGuard, 0, blockCount, true, pinned);
          const score = scorer.pairs >= MIN_SEARCH_PAIRS ? sign * scorer.contrastDb * Math.sqrt(scorer.pairs) : 0;
          candidates++;
          tried.push({ tc: t, stretch: s, score });
          if (score > bestScore) bestScore = score;
        }
      }
      if (tried.length === 0 || !(bestScore > 0)) break;
      // The score is flat wherever every edge sits inside the guard; the middle of that plateau is the estimate.
      let wSum = 0;
      let tSum = 0;
      let sSum = 0;
      for (const c of tried) {
        if (c.score >= bestScore * 0.998) {
          wSum++;
          tSum += c.tc;
          sSum += c.stretch;
        }
      }
      tc = tSum / wSum;
      stretch = sSum / wSum;
      stepT /= 4;
      stepS /= 4;
    }
    const offsetSeconds = tc - stretch * planPivot;
    const score = scorer.score(offsetSeconds, stretch, guard, 0, blockCount, true);
    return { offsetSeconds, stretch, score, pairs: scorer.pairs, contrastDb: scorer.contrastDb };
  };

  const pick = (anchors: Anchor[], sign: 1 | -1): AlignFit | null => {
    let best: Anchor | null = null;
    for (const a of anchors) {
      const widened = widen({ ...a, score: sign * a.score }, sign);
      if (!best || widened.score > best.score) best = widened;
    }
    return best ? refine(best, sign) : null;
  };

  return { positive: pick(anchorsPositive, 1), negative: pick(anchorsNegative, -1), candidates };
}
