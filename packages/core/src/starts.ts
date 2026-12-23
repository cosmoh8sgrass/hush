import type { Preview } from './preview.js';
import { AS_SLICED, levelDuring, parseWindows } from './schedule.js';
import type { QuietWindow } from './types.js';

/** One print, started at one time. Times in epoch milliseconds. */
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
  /** When it pauses for its owner in the quiet hours. */
  nightPauses: number[];
  /** Tool changes in the quiet hours. Hush slows the way to the dock; the start and stop there are the printer's own. */
  nightToolChanges: number;
  /** Limits loosened to be done in time. */
  loosened: boolean;
  /** Not done by the finish time asked for, not even as sliced. */
  late: boolean;
}

export interface Clock {
  quietHours: readonly QuietWindow[];
  utcOffsetMinutes: number;
  marginMinutes: number;
}

/** What a preview means for the start it was made for. `lead`: seconds before the first layer. */
export function startOf(preview: Preview, lead: number, at: number, { quietHours, utcOffsetMinutes, marginMinutes }: Clock): Start {
  // After a quiet last layer the end of the print is quiet too, and the engine's report counts it.
  const last = preview.stretches.at(-1);
  const end = last?.quiet ? preview.after - last.end : 0;
  return {
    at,
    finish: at + preview.after * 1000,
    seconds: preview.after,
    added: preview.after - preview.before,
    quietSeconds: preview.quietSeconds + end,
    loudStart: lead > 0 && levelDuring(at, at + lead * 1000, parseWindows(quietHours), utcOffsetMinutes, marginMinutes) !== AS_SLICED,
    nightPauses: preview.pauses.filter((pause) => pause.quiet).map((pause) => at + pause.at * 1000),
    nightToolChanges: preview.toolChanges.quiet,
    loosened: preview.loosened,
    late: preview.deadlineMet === false,
  };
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
