/**
 * The publication rule: given an analysis, may a figure be shown, and with
 * how much trust?
 *
 * `analyzeAB` and `compareTwoRecordings` report everything they found and
 * list their reservations. A meter page has a narrower duty: it shows one
 * number to an owner who will repeat it. So some reservations withhold the
 * figure altogether, because with them the number is either unreliable in
 * size (too few blocks, a fit that only just stands out, gaps), biased by the
 * phone (clipping, gain control), or of unknown sign (block order not
 * confirmed). Withholding costs results. How many, and how often a figure is
 * shown when there was nothing to measure, is in the README under "Measured
 * accuracy" and comes from scripts/accuracy.ts.
 */

import type { ABReason, ABResult } from './ab.js';
import type { CompareReason, ComparisonResult } from './compare.js';
import type { LevelTrace } from './types.js';

/** 'solid': a figure without reservations. 'reserved': a figure with reservations listed. 'none': no figure. */
export type Trust = 'solid' | 'reserved' | 'none';

export type Blocker =
  | 'too-short'
  | 'not-aligned'
  | 'few-blocks'
  | 'order-unconfirmed'
  | 'marginal-fit'
  | 'marks-disagree'
  | 'clipping'
  | 'agc-on'
  | 'agc-suspected'
  | 'step-wrong'
  | 'setup-differs'
  /** The phone was moved so often that too few blocks were left. Never the only one: a move costs blocks, not the figure. */
  | 'phone-moved'
  /** More than a tenth of a recording has no audio in it. */
  | 'gaps';

const BLOCKING: ReadonlySet<ABReason | CompareReason> = new Set<ABReason | CompareReason>([
  'too-short',
  'not-aligned',
  'few-blocks',
  'order-unconfirmed',
  'marginal-fit',
  'marks-disagree',
  'clipping',
  'agc-on',
  'agc-suspected',
  'step-wrong',
  'setup-differs',
]);

/**
 * Largest share of a recording that may be missing. The analysis itself copes
 * with gaps, but a phone that stopped listening for more than this was not
 * measuring the print it claims to describe.
 */
export const MAX_MISSING_SHARE = 0.1;

export interface Figure {
  /** Quiet minus normal, dB. Negative: quiet was quieter. */
  quietMinusNormalDb: number;
  /** 95 % interval of that figure, low end first. */
  ci95: [number, number];
}

export interface Verdict {
  trust: Trust;
  /** Null when `trust` is 'none'. */
  figure: Figure | null;
  /** Why there is no figure. Empty unless `trust` is 'none'. */
  blockers: Blocker[];
  /** Seconds without audio, summed over the recordings. */
  missingSeconds: number;
  /** Largest share of any one recording that is missing, 0..1. */
  missingShare: number;
}

/** Seconds of a trace that hold no audio: the capture was paused, or the page was suspended. */
export function missingSeconds(trace: LevelTrace): number {
  let missing = 0;
  for (let i = 0; i < trace.levels.length; i++) if (trace.levels[i] !== trace.levels[i]) missing++;
  return missing * trace.frameSeconds;
}

/** The measured difference as quiet minus normal, whatever the verdict. Null when nothing was measured. */
export function measuredFigure(result: ABResult | ComparisonResult): Figure | null {
  const d = result.difference;
  if (result.status !== 'ok' || !d) return null;
  // The analysis reports normal minus quiet; the page states quiet minus normal, which flips the sign and the ends of the interval.
  return { quietMinusNormalDb: 0 - d.meanDb, ci95: [0 - d.ci95[1], 0 - d.ci95[0]] };
}

/**
 * Applies the publication rule. `traces` are the recordings the result was
 * computed from: one for an A/B result, two for a comparison.
 */
export function judge(result: ABResult | ComparisonResult, traces: readonly LevelTrace[]): Verdict {
  let missing = 0;
  let missingShare = 0;
  for (const trace of traces) {
    const seconds = missingSeconds(trace);
    missing += seconds;
    const total = trace.levels.length * trace.frameSeconds;
    if (total > 0) missingShare = Math.max(missingShare, seconds / total);
  }

  const blockers: Blocker[] = [];
  for (const reason of result.reasons as readonly (ABReason | CompareReason)[]) {
    if (BLOCKING.has(reason)) blockers.push(reason as Blocker);
  }
  if (missingShare > MAX_MISSING_SHARE) blockers.push('gaps');
  if (blockers.length > 0 && (result.reasons as readonly string[]).includes('phone-moved')) blockers.push('phone-moved');

  const figure = measuredFigure(result);
  if (!figure || blockers.length > 0) {
    // A result with no figure and no listed reason would be unexplained; the status is the reason then.
    if (blockers.length === 0) blockers.push(result.status === 'not-aligned' ? 'not-aligned' : 'too-short');
    return { trust: 'none', figure: null, blockers, missingSeconds: missing, missingShare };
  }
  return { trust: result.confidence === 'high' ? 'solid' : 'reserved', figure, blockers, missingSeconds: missing, missingShare };
}
