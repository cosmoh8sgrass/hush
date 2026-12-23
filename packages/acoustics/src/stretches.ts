/**
 * The quick test: normal and quiet turned on and off by hand while one print runs.
 *
 * An A/B test print needs half an hour. An owner who can switch the printer from its console
 * can have an answer in minutes: listen to a stretch, switch, wait for the change to take
 * hold, listen again. Each stretch is written down as it happens, so the schedule here is a
 * record and not a prediction, and the A/B analysis reads it as a plan whose times are known.
 */

import type { PlanTimeline, SyncPoint } from './types.js';

/** A length of time the printer spent in one state, seconds of the recording. The wait after the switch is not in it. */
export interface Stretch {
  quiet: boolean;
  start: number;
  end: number;
}

/** Four of each: the fewest that give the analysis its four independent pairs (`DEFAULT_MIN_PAIRS`). */
export const QUICK_STRETCHES = 8;

/**
 * Left out after each switch. The firmware finishes the moves it has already planned under the
 * old limits, "a few seconds" by the macro pack's own test notes; the A/B analysis leaves out the same 8 s.
 */
export const QUICK_SETTLE_SECONDS = 8;

/**
 * The stretches as a plan, with the marks that say its clock is the recording's. Give both to
 * the recording (`plan`, `sync`) and `analyzeAB` compares neighbouring stretches.
 */
export function planOfStretches(stretches: readonly Stretch[], quietLevel: string): { plan: PlanTimeline; sync: SyncPoint[] } {
  const sorted = stretches.slice().sort((a, b) => a.start - b.start);
  const totalSeconds = sorted[sorted.length - 1]?.end ?? 0;
  return {
    plan: {
      totalSeconds,
      switchedByHand: true,
      segments: sorted.map((s) => ({ quiet: s.quiet, level: s.quiet ? quietLevel : 'normal', start: s.start, end: s.end })),
    },
    sync: [
      { planSeconds: 0, recordingSeconds: 0 },
      { planSeconds: totalSeconds, recordingSeconds: totalSeconds },
    ],
  };
}
