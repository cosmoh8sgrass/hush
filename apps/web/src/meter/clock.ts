/**
 * Where a print should be, going by the owner's marks and the plan's predicted times. The live
 * view uses it to say which block is printing. The analysis works from the marks themselves.
 */
import { DEFAULT_STRETCH_RANGE, planBlocks, type PlanBlock, type PlanTimeline } from '@u1-hush/acoustics';
import type { Mark } from './flow';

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

/** Seconds of the plan that have passed, going on at the plan's own pace from the owner's last mark. Null before the first one. */
export function planSecondsAt(marks: readonly Mark[], now: number): number | null {
  const last = marks[marks.length - 1];
  return last ? last.planSeconds + Math.max(0, now - last.at) / 1000 : null;
}

/** A later moment worth marking: the start of a block, which the printer's screen shows as a layer number. */
export interface MarkPoint {
  planSeconds: number;
  layer: number;
}

/** Every block start the owner could mark, in print order. */
export function markPoints(plan: PlanTimeline): MarkPoint[] {
  return plan.segments.flatMap((s) => (s.layer === undefined ? [] : [{ planSeconds: s.start, layer: s.layer }]));
}

/**
 * The next block start to offer once the first mark is in: the first one that is still ahead,
 * from the middle of the print on, where a second mark corrects the pace best.
 */
export function nextMarkPoint(plan: PlanTimeline, planNow: number): MarkPoint | null {
  const points = markPoints(plan);
  const middle = (plan.firstLayerSeconds ?? 0) / 2 + plan.totalSeconds / 2;
  return points.find((p) => p.planSeconds > planNow - LATE_TAP_SECONDS && p.planSeconds >= middle) ?? null;
}

/** A layer that has just started can still be marked for this long, because the plan's clock may be a little ahead. */
const LATE_TAP_SECONDS = 30;

/** Listening after the print, which also gives the analysis the room level at the end. */
const MIN_TAIL_SECONDS = 60;

/**
 * When the meter stops by itself, in epoch milliseconds: later than the slowest pace the
 * analysis accepts, plus a tail. It counts from the last mark, or from the start of the
 * recording when there is none. A print that runs slower than that is cut short, and the
 * analysis works with the part it has.
 */
export function autoStopAt(plan: PlanTimeline, startedAt: number, marks: readonly Mark[]): number {
  const last = marks[marks.length - 1] ?? { planSeconds: 0, at: startedAt };
  const left = Math.max(0, plan.totalSeconds - last.planSeconds);
  return last.at + 1000 * Math.ceil(left * DEFAULT_STRETCH_RANGE[1] + Math.max(MIN_TAIL_SECONDS, 0.05 * plan.totalSeconds));
}
