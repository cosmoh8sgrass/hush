/**
 * Where a print should be, going by the plan's predicted times. The live view uses it to
 * say which block is probably printing. The result never uses it: the analysis finds
 * where the plan sits in the sound by itself.
 */
import { DEFAULT_STRETCH_RANGE, planBlocks, type PlanBlock, type PlanTimeline } from '@u1-hush/acoustics';

export type PlanPosition =
  | { state: 'before'; secondsToStart: number }
  | { state: 'in'; index: number; count: number; block: PlanBlock; remainingSeconds: number }
  | { state: 'after' };

export function planPosition(plan: PlanTimeline, secondsSincePrintStart: number): PlanPosition {
  const blocks = planBlocks(plan);
  const first = blocks[0];
  if (!first) return { state: 'after' };
  if (secondsSincePrintStart < first.start) return { state: 'before', secondsToStart: first.start - secondsSincePrintStart };
  const index = blocks.findIndex((b) => secondsSincePrintStart < b.end);
  const block = blocks[index];
  if (index < 0 || !block) return { state: 'after' };
  return { state: 'in', index, count: blocks.length, block, remainingSeconds: block.end - secondsSincePrintStart };
}

/** Listening after the print, which also gives the analysis the room level at the end. */
const MIN_TAIL_SECONDS = 60;

/**
 * Seconds after the print started at which the meter stops by itself: later than the
 * slowest pace the analysis accepts, plus a tail. A print that runs slower than that is
 * cut short, and the analysis works with the part it has.
 */
export function autoStopSeconds(plan: PlanTimeline): number {
  return Math.ceil(plan.totalSeconds * DEFAULT_STRETCH_RANGE[1] + Math.max(MIN_TAIL_SECONDS, 0.05 * plan.totalSeconds));
}
