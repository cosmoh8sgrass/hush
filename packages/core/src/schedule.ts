/**
 * Which layers are quiet. Pure functions over predicted layer times, so they can be
 * tested without a simulator. See "Quiet hours and finish-by" in docs/ARCHITECTURE.md.
 */
import type { QuietWindow } from './types.js';

const MINUTE = 60_000;
const DAY = 86_400_000;

/** A quiet window as minutes after local midnight. `length` is 1..1440 minutes. */
export interface WindowSpan {
  start: number;
  length: number;
}

function parseClock(text: string, what: string): number {
  const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(text);
  const hours = m ? Number(m[1]) : NaN;
  const minutes = m ? Number(m[2]) : NaN;
  // "24:00" is accepted as the end of the day.
  if (!m || hours > 24 || minutes > 59 || (hours === 24 && minutes !== 0)) {
    throw new RangeError(`Quiet hours: ${what} "${text}" is not a time of day like "22:00".`);
  }
  return (hours * 60 + minutes) % 1440;
}

/**
 * Validate quiet windows. A window whose end is not after its start wraps midnight
 * ("22:00" to "07:00"); equal start and end mean the whole day.
 */
export function parseWindows(windows: ReadonlyArray<QuietWindow>): WindowSpan[] {
  return windows.map((w) => {
    const start = parseClock(w.start, 'start');
    const end = parseClock(w.end, 'end');
    return { start, length: end > start ? end - start : end + 1440 - start };
  });
}

/**
 * True when any part of [fromMs, toMs] (epoch milliseconds) falls inside a quiet window
 * widened by the margin on both sides. Windows repeat every day on the wall clock that is
 * `utcOffsetMinutes` ahead of UTC; a change of offset during the print (daylight saving)
 * is not modelled.
 */
export function touchesQuiet(
  fromMs: number,
  toMs: number,
  windows: ReadonlyArray<WindowSpan>,
  utcOffsetMinutes: number,
  marginMinutes: number,
): boolean {
  const a = fromMs + utcOffsetMinutes * MINUTE;
  const b = toMs + utcOffsetMinutes * MINUTE;
  const margin = marginMinutes * MINUTE;
  // A window that started the day before can still be running, hence the extra day on each side.
  const firstDay = Math.floor((a - margin) / DAY) - 1;
  const lastDay = Math.floor((b + margin) / DAY) + 1;
  for (const w of windows) {
    for (let day = firstDay; day <= lastDay; day++) {
      const start = day * DAY + w.start * MINUTE - margin;
      const end = start + w.length * MINUTE + 2 * margin;
      if (a <= end && b >= start) return true;
    }
  }
  return false;
}

/** Predicted seconds of each layer as sliced and at the quiet level, plus what surrounds the layers. */
export interface LayerTimes {
  /** Seconds from print start to the first layer. */
  lead: number;
  normal: number[];
  quiet: number[];
  /** Seconds after the last layer (end G-code). */
  tail: number;
}

export interface QuietPlan {
  /** Per layer: true when it prints at the quiet level. */
  quiet: boolean[];
  /** Predicted total seconds of the print under this plan. */
  totalSeconds: number;
}

/**
 * Walk the layers with a clock. A layer is quiet when, printed as sliced, any part of it
 * would fall inside a quiet window (with the margin); a quiet layer then advances the
 * clock by its quiet duration.
 */
export function planQuietHours(
  times: LayerTimes,
  startAtMs: number,
  windows: ReadonlyArray<WindowSpan>,
  utcOffsetMinutes: number,
  marginMinutes: number,
): QuietPlan {
  const quiet: boolean[] = [];
  let t = times.lead;
  for (let i = 0; i < times.normal.length; i++) {
    const normal = times.normal[i] as number;
    const from = startAtMs + t * 1000;
    const isQuiet = touchesQuiet(from, from + normal * 1000, windows, utcOffsetMinutes, marginMinutes);
    quiet.push(isQuiet);
    t += isQuiet ? (times.quiet[i] as number) : normal;
  }
  return { quiet, totalSeconds: t + times.tail };
}

/** Predicted total of a plan that is quiet in every layer. */
export function planAllQuiet(times: LayerTimes): QuietPlan {
  let t = times.lead;
  for (const q of times.quiet) t += q;
  return { quiet: times.quiet.map(() => true), totalSeconds: t + times.tail };
}

export interface AbPlan extends QuietPlan {
  blocks: Array<{ quiet: boolean; firstLayer: number; lastLayer: number }>;
}

/** Layers left as sliced before the first A/B block: first layers are slow and not representative. */
export const AB_LEAD_LAYERS = 2;

/**
 * Alternate normal and quiet blocks, switching at layer boundaries, each block at least
 * `blockSeconds` long by predicted time, the first one normal. Layers left over at the
 * end that cannot fill a block extend the last block.
 */
export function planAbTest(times: LayerTimes, blockSeconds: number): AbPlan {
  const n = times.normal.length;
  const quiet: boolean[] = new Array<boolean>(n).fill(false);
  const blocks: AbPlan['blocks'] = [];
  let i = Math.min(AB_LEAD_LAYERS, n);
  let mode = false;
  while (i < n) {
    const first = i;
    let duration = 0;
    while (i < n && duration < blockSeconds) {
      duration += (mode ? times.quiet[i] : times.normal[i]) as number;
      quiet[i] = mode;
      i++;
    }
    const previous = blocks[blocks.length - 1];
    if (duration < blockSeconds && previous) {
      for (let k = first; k < i; k++) quiet[k] = previous.quiet;
      previous.lastLayer = i - 1;
    } else {
      blocks.push({ quiet: mode, firstLayer: first, lastLayer: i - 1 });
    }
    mode = !mode;
  }
  let t = times.lead;
  for (let k = 0; k < n; k++) t += (quiet[k] ? times.quiet[k] : times.normal[k]) as number;
  return { quiet, blocks, totalSeconds: t + times.tail };
}
