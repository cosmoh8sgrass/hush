import { DEFAULT_MARGIN_MINUTES, previewPlan, startOf } from '@u1-hush/core';
import type { HushOptions, HushSession, Preview, PrintTimes, Start } from '@u1-hush/core';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** The engine keeps outer walls as sliced only in a print that is quiet in part, unless told what to do. */
function timesAt(session: HushSession, options: HushOptions, protectSurface: boolean, step: (fraction: number) => void): PrintTimes {
  const levels = [...new Set((options.quietHours ?? []).map((window) => window.level ?? options.level))];
  const quiet = levels.map((level, i) => {
    const { limitAuxFan, limitCoverFan } = options;
    const fans = { ...(limitAuxFan === undefined ? {} : { limitAuxFan }), ...(limitCoverFan === undefined ? {} : { limitCoverFan }) };
    return [typeof level === 'string' ? level : level.id, session.quietTimes(level, { protectSurface, ...fans }, (f) => step((i + f) / levels.length))] as const;
  });
  return { ...session.slicedTimes(), quiet: Object.fromEntries(quiet) };
}

export interface StartFinder {
  /** Seconds the print takes as sliced, and the part of them before the first layer. */
  sliced: number;
  lead: number;
  /** How often the print changes tools. */
  toolChanges: number;
  at: (startAt: number) => Start;
}

/** What starting a print at any time would do. The simulating is done once; a start is then answered in well under a millisecond. */
export function startFinder(session: HushSession, options: HushOptions, onProgress: (fraction: number) => void = () => {}): StartFinder {
  const sliced = session.slicedTimes((f) => onProgress(f / 3));
  const partly = timesAt(session, options, options.protectSurface ?? true, (f) => onProgress((1 + f) / 3));
  const wholly = options.protectSurface === undefined ? timesAt(session, options, false, (f) => onProgress((2 + f) / 3)) : partly;

  const at = (startAt: number): Start => {
    const utcOffsetMinutes = -new Date(startAt).getTimezoneOffset();
    const settings = { ...options, startAt, utcOffsetMinutes, marginMinutes: DEFAULT_MARGIN_MINUTES };
    const plan = (times: PrintTimes): Preview => previewPlan(times, settings) as Preview;
    let preview = plan(partly);
    if (preview.stretches.length === 1 && preview.stretches[0]?.quiet) preview = plan(wholly);
    return startOf(preview, sliced.lead, startAt, { quietHours: options.quietHours ?? [], utcOffsetMinutes, marginMinutes: DEFAULT_MARGIN_MINUTES });
  };
  return { sliced: sliced.lead + sliced.normal.reduce((sum, seconds) => sum + seconds, 0) + sliced.tail, lead: sliced.lead, toolChanges: sliced.toolChanges?.length ?? 0, at };
}

/** `from`, and then every round `minutes` of the clock on the wall for a day. */
export function daysStarts(from: number, minutes: number): number[] {
  const first = new Date(from);
  first.setMinutes(Math.floor(first.getMinutes() / minutes) * minutes + minutes, 0, 0);
  const starts = [from];
  for (let at = first.getTime(); at <= from + DAY; at += minutes * MINUTE) starts.push(at);
  return starts;
}

/** The last start that makes the finish time with the limits as they were asked for; one with the start routine in the quiet hours only when there is no other. */
export function latestStart(starts: readonly Start[]): Start | null {
  const inTime = starts.filter((start) => !start.late && !start.loosened);
  return inTime.filter((start) => !start.loudStart).at(-1) ?? inTime.at(-1) ?? null;
}
