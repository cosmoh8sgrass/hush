import { AS_SLICED, DEFAULT_MARGIN_MINUTES, levelDuring, parseWindows, previewPlan } from '@u1-hush/core';
import type { HushOptions, HushSession, Preview, PrintTimes } from '@u1-hush/core';

/** One print, started at one time. */
export interface Start {
  at: number;
  finish: number;
  /** What it takes, start to end, and how much longer that is than as sliced. */
  seconds: number;
  added: number;
  quietSeconds: number;
  /**
   * The printer's start routine, which Hush leaves as it is, would run in the quiet hours. The
   * layers never do: every one that touches them gets their level.
   */
  loudStart: boolean;
  /** When it pauses for its owner in the quiet hours, epoch milliseconds. */
  nightPauses: number[];
  /** Limits loosened to be done in time. */
  loosened: boolean;
  /** Not done by the finish time asked for, not even as sliced. */
  late: boolean;
}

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
  at: (startAt: number) => Start;
}

/** What starting a print at any time would do. The simulating is done once; a start is then answered in well under a millisecond. */
export function startFinder(session: HushSession, options: HushOptions, onProgress: (fraction: number) => void = () => {}): StartFinder {
  const sliced = session.slicedTimes((f) => onProgress(f / 3));
  const partly = timesAt(session, options, options.protectSurface ?? true, (f) => onProgress((1 + f) / 3));
  const wholly = options.protectSurface === undefined ? timesAt(session, options, false, (f) => onProgress((2 + f) / 3)) : partly;
  const windows = parseWindows(options.quietHours ?? [], () => 0);

  const at = (startAt: number): Start => {
    const utcOffsetMinutes = -new Date(startAt).getTimezoneOffset();
    const settings = { ...options, startAt, utcOffsetMinutes, marginMinutes: DEFAULT_MARGIN_MINUTES };
    const plan = (times: PrintTimes): Preview => previewPlan(times, settings) as Preview;
    let preview = plan(partly);
    if (preview.stretches.length === 1 && preview.stretches[0]?.quiet) preview = plan(wholly);
    // After a quiet last layer the end of the print is quiet too, and the engine's report counts it.
    const last = preview.stretches.at(-1);
    const end = last?.quiet ? preview.after - last.end : 0;
    return {
      at: startAt,
      finish: startAt + preview.after * 1000,
      seconds: preview.after,
      added: preview.after - preview.before,
      quietSeconds: preview.quietSeconds + end,
      loudStart: sliced.lead > 0 && levelDuring(startAt, startAt + sliced.lead * 1000, windows, utcOffsetMinutes, DEFAULT_MARGIN_MINUTES) !== AS_SLICED,
      nightPauses: preview.pauses.filter((pause) => pause.quiet).map((pause) => startAt + pause.at * 1000),
      loosened: preview.loosened,
      late: preview.deadlineMet === false,
    };
  };
  return { sliced: sliced.lead + sliced.normal.reduce((sum, seconds) => sum + seconds, 0) + sliced.tail, lead: sliced.lead, at };
}

/** `from`, and then every round `minutes` of the clock on the wall for a day. */
export function daysStarts(from: number, minutes: number): number[] {
  const first = new Date(from);
  first.setMinutes(Math.floor(first.getMinutes() / minutes) * minutes + minutes, 0, 0);
  const starts = [from];
  for (let at = first.getTime(); at <= from + DAY; at += minutes * MINUTE) starts.push(at);
  return starts;
}

/**
 * The start that is done first, among those that keep the start routine out of the quiet hours and
 * make the finish time. One that would stand still at night until its owner is up is not done first
 * at all, so it is only taken when there is no other.
 */
export function bestStart(starts: readonly Start[]): Start | null {
  const fit = starts.filter((start) => !start.loudStart && !start.late);
  const awake = fit.filter((start) => start.nightPauses.length === 0);
  return (awake.length > 0 ? awake : fit).reduce<Start | null>((best, start) => (best === null || start.finish < best.finish ? start : best), null);
}

/** The last start that makes the finish time with the limits as they were asked for; one with the start routine in the quiet hours only when there is no other. */
export function latestStart(starts: readonly Start[]): Start | null {
  const inTime = starts.filter((start) => !start.late && !start.loosened);
  return inTime.filter((start) => !start.loudStart).at(-1) ?? inTime.at(-1) ?? null;
}
