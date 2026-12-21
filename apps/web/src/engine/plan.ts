import type { PlanSegment, PlanTimeline } from '@u1-hush/core';

export type { PlanSegment, PlanTimeline };

/**
 * Read the plan text carried by a meter link. Throws with a sentence that says what is
 * wrong with it.
 *
 * This is the one engine function the page calls directly. It is string work on a few
 * dozen characters, and a phone that opens a meter link should not have to start the
 * whole engine to learn the schedule.
 */
export { decodePlan } from '@u1-hush/core';

/** The segment that is printing at a given time from print start, or null outside the plan. */
export function segmentAt(timeline: PlanTimeline, seconds: number): { index: number; segment: PlanSegment } | null {
  for (let index = 0; index < timeline.segments.length; index += 1) {
    const segment = timeline.segments[index];
    if (segment && seconds >= segment.start && seconds < segment.end) return { index, segment };
  }
  return null;
}

/** Seconds of the plan spent quiet and not quiet. */
export function planTotals(timeline: PlanTimeline): { quiet: number; normal: number } {
  let quiet = 0;
  let normal = 0;
  for (const segment of timeline.segments) {
    const length = Math.max(0, segment.end - segment.start);
    if (segment.quiet) quiet += length;
    else normal += length;
  }
  return { quiet, normal };
}
