import type { PlanSegment, PlanTimeline } from '@u1-hush/acoustics';

/** What a followed print is doing at one moment. All times in epoch milliseconds. */
export interface Moment {
  phase: 'before' | 'normal' | 'quiet' | 'done';
  /** Level of the stretch that is on, "normal" outside the quiet ones. */
  level: string;
  /** When the printer next goes quiet, or stops being quiet. Null when it stays as it is to the end. */
  nextAt: number | null;
  /** The level that starts then, "normal" for full speed. */
  nextLevel: string | null;
  doneAt: number;
}

const FULL_SPEED = 'normal';

/** Quiet stretches that follow each other are one: what matters is when the noise changes. */
export function momentOf(plan: PlanTimeline, startAt: number, now: number): Moment {
  const at = (seconds: number): number => startAt + seconds * 1000;
  const doneAt = at(plan.totalSeconds);
  const quiet = plan.segments.filter((segment) => segment.quiet);
  const levelAt = (time: number): PlanSegment | undefined => quiet.find((segment) => at(segment.start) <= time && time < at(segment.end));
  const next = quiet.find((segment) => at(segment.start) > now);
  if (now >= doneAt) return { phase: 'done', level: FULL_SPEED, nextAt: null, nextLevel: null, doneAt };
  const on = now >= startAt ? levelAt(now) : undefined;
  if (!on) {
    return { phase: now < startAt ? 'before' : 'normal', level: FULL_SPEED, nextAt: next ? at(next.start) : null, nextLevel: next?.level ?? null, doneAt };
  }
  let end = on.end;
  for (const segment of quiet) if (segment.start === end) end = segment.end;
  // The end block after the last quiet layer parks and cools down in seconds.
  const last = plan.segments[plan.segments.length - 1];
  const toTheEnd = last !== undefined && end >= last.end;
  return { phase: 'quiet', level: on.level, nextAt: toTheEnd ? null : at(end), nextLevel: toTheEnd ? null : FULL_SPEED, doneAt };
}

/** The start that puts the first layer at `now`. Heating before it takes minutes more or less than predicted. */
export function startFromFirstLayer(plan: PlanTimeline, now: number): number {
  return now - (plan.firstLayerSeconds ?? 0) * 1000;
}
