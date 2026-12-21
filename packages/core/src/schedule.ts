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
 * Bounds of an A/B block's length, seconds of predicted time, while two layers take less
 * than the shortest block.
 */
export const AB_MIN_BLOCK_SECONDS = 90;
export const AB_MAX_BLOCK_SECONDS = 240;

/** Fewest layers in an A/B block, when the print has enough of them. */
const AB_MIN_BLOCK_LAYERS = 2;

/** Seed of the block lengths. Fixed, so the same file always gets the same plan. */
const AB_SEED = 0x48555348;

/** mulberry32: a small deterministic generator, uniform in [0, 1). */
function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Alternate normal and quiet blocks after `AB_LEAD_LAYERS` sliced layers, the first block
 * normal. The meter lines a recording up with the plan by the pattern of block lengths, and
 * blocks of one length would fit just as well one block late with normal and quiet swapped;
 * so each block aims at its own length from a fixed uneven sequence between
 * `AB_MIN_BLOCK_SECONDS` and `AB_MAX_BLOCK_SECONDS`. Blocks switch at layer boundaries and
 * take at least two layers. Where two layers take longer than the shortest block, every
 * block would be cut at two layers and come out the same length, so the range is
 * stretched in proportion from the time of the next two layers. Layers left over at the
 * end that cannot make a block of their own extend the last block.
 */
export function planAbTest(times: LayerTimes): AbPlan {
  const n = times.normal.length;
  const quiet: boolean[] = new Array<boolean>(n).fill(false);
  const blocks: AbPlan['blocks'] = [];
  const random = seededRandom(AB_SEED);
  let i = Math.min(AB_LEAD_LAYERS, n);
  let mode = false;
  while (i < n) {
    const layerTimes = mode ? times.quiet : times.normal;
    let shortest = 0;
    for (let k = i; k < Math.min(n, i + AB_MIN_BLOCK_LAYERS); k++) shortest += layerTimes[k] as number;
    const base = Math.max(AB_MIN_BLOCK_SECONDS, shortest);
    const aim = base + base * (AB_MAX_BLOCK_SECONDS / AB_MIN_BLOCK_SECONDS - 1) * random();
    const first = i;
    let duration = 0;
    while (i < n && (duration < aim || i - first < AB_MIN_BLOCK_LAYERS)) {
      duration += layerTimes[i] as number;
      quiet[i] = mode;
      i++;
    }
    const previous = blocks[blocks.length - 1];
    if ((duration < AB_MIN_BLOCK_SECONDS || i - first < AB_MIN_BLOCK_LAYERS) && previous) {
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
