import { clockFromMarks, DEFAULT_STRETCH_RANGE, type PlanTimeline, type Recording, type SyncPoint } from '@u1-hush/acoustics';
import { formatClock, localDayIndex, localDayStart, parseClock, runtimeUtcOffset } from '../lib/format';

const DAY_MS = 86_400_000;
/** A print can have begun this long before the phone was put down. */
const BEFORE_MS = 12 * 3600_000;
/** Or have ended this long after it was picked up. */
const AFTER_MS = 6 * 3600_000;

/** Seconds of the recording at a clock time such as "23:40", or null when no such moment is near the recording. */
export function secondsAtClock(recording: Pick<Recording, 'startedAt' | 'durationSeconds'>, text: string): number | null {
  const minutes = parseClock(text);
  if (minutes === null) return null;
  const start = Date.parse(recording.startedAt);
  const offset = runtimeUtcOffset(start);
  const earliest = start - BEFORE_MS;
  const end = start + 1000 * recording.durationSeconds + AFTER_MS;
  const midnight = localDayStart(localDayIndex(earliest, offset), offset);
  const near = [0, 1, 2].map((day) => midnight + day * DAY_MS + minutes * 60_000).filter((at) => at >= earliest && at <= end);
  // While the phone was listening, if there is such a moment; a time before that is the second guess.
  const at = near.find((t) => t >= start) ?? near[0];
  return at === undefined ? null : (at - start) / 1000;
}

/** The clock time of a mark, for the field it was typed in. */
export function clockOfMark(recording: Recording, planSeconds: number): string {
  const mark = recording.sync?.find((s) => s.planSeconds === planSeconds);
  if (!mark) return '';
  const at = Date.parse(recording.startedAt) + 1000 * mark.recordingSeconds;
  return formatClock(at, runtimeUtcOffset(at));
}

/** Marks from the clock times the owner gives in the morning, or a sentence on why they cannot be right. */
export function marksFromClock(recording: Recording, plan: PlanTimeline, firstLayer: string, end: string): SyncPoint[] | string {
  const marks: SyncPoint[] = [];
  for (const [text, planSeconds] of [
    [firstLayer, plan.firstLayerSeconds ?? 0],
    [end, plan.totalSeconds],
  ] as const) {
    if (text === '') continue;
    const recordingSeconds = secondsAtClock(recording, text);
    if (recordingSeconds === null) return `${text} is not near this log.`;
    marks.push({ planSeconds, recordingSeconds });
  }
  if (marks.length > 1 && !clockFromMarks(marks, DEFAULT_STRETCH_RANGE)) return 'These two times do not fit this print: check them, or that the plan is the right one.';
  return marks;
}
