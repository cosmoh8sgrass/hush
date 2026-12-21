/**
 * The plan as a timeline, so the noise meter on a phone knows when the print is meant to be
 * quiet. The meter's package (`@u1-hush/acoustics`) owns the text form of it for links and
 * QR codes; its `PlanTimeline` has the same shape as the one here.
 */
import type { HushReport, PlanSegment, PlanTimeline } from './types.js';

/** Round to whole seconds, drop what rounds to nothing, merge neighbours at the same level, fill gaps as normal. */
function tidy(timeline: PlanTimeline): PlanTimeline {
  const segments: PlanSegment[] = [];
  const add = (level: string, start: number, end: number): void => {
    if (end <= start) return;
    const last = segments[segments.length - 1];
    if (last && last.level === level) last.end = end;
    else segments.push({ quiet: level !== 'normal', level, start, end });
  };
  let clock = 0;
  for (const s of timeline.segments) {
    if (!Number.isFinite(s.start) || !Number.isFinite(s.end) || s.end < s.start) {
      throw new RangeError('Plan: a segment has no valid start and end.');
    }
    if (s.quiet !== (s.level !== 'normal')) {
      throw new RangeError(`Plan: a segment at level "${s.level}" is marked ${s.quiet ? 'quiet' : 'not quiet'}.`);
    }
    const start = Math.round(s.start);
    const end = Math.round(s.end);
    if (start < clock) throw new RangeError('Plan: segments overlap or are out of order.');
    add('normal', clock, start);
    add(s.level, start, end);
    clock = end;
  }
  const total = Math.max(clock, Number.isFinite(timeline.totalSeconds) ? Math.round(timeline.totalSeconds) : 0);
  add('normal', clock, total);
  return { totalSeconds: total, segments };
}

/** When the print is quiet, in seconds from print start, taken from the final simulation in the report. */
export function planTimeline(report: HushReport): PlanTimeline {
  const segments: PlanSegment[] = report.layers.map((layer) => ({
    quiet: layer.level !== 'normal',
    level: layer.level,
    start: layer.startTime,
    end: layer.endTime,
  }));
  // A quiet end block runs on to the end of the print; `tidy` fills the start block, and an
  // end block left as sliced, in as normal.
  const last = segments[segments.length - 1];
  if (report.endQuiet && last && last.quiet) last.end = Math.max(last.end, report.after.time);
  return tidy({ totalSeconds: report.after.time, segments });
}
