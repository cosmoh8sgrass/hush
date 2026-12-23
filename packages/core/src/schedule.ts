/**
 * Which layers are quiet, and at which level. Pure functions over predicted layer times, so they can be
 * tested without a simulator. See "Quiet hours and finish-by" in docs/ARCHITECTURE.md.
 */
import type { QuietWindow } from './types.js';

const MINUTE = 60_000;
const DAY = 86_400_000;

/** A quiet window as minutes after local midnight. `length` is 1..1440 minutes. */
export interface WindowSpan {
  start: number;
  length: number;
  /** Which of the plan's levels these hours use, counted from the quietest. */
  level: number;
  /** The days of the week it starts on, 0 for Monday. Absent: every day. */
  days?: readonly number[];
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
export function parseWindows(windows: ReadonlyArray<QuietWindow>, levelOf: (window: QuietWindow) => number = () => 0): WindowSpan[] {
  return windows.map((w) => {
    const start = parseClock(w.start, 'start');
    const end = parseClock(w.end, 'end');
    if (w.days?.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) throw new RangeError('Quiet hours: days are numbers from 0 for Monday to 6 for Sunday.');
    return { start, length: end > start ? end - start : end + 1440 - start, level: levelOf(w), ...(w.days ? { days: w.days } : {}) };
  });
}

/** Day of the week, 0 for Monday, of a day counted from 1 January 1970, a Thursday. */
export function weekday(day: number): number {
  return (((day + 3) % 7) + 7) % 7;
}

/** In a plan: this layer prints as sliced. */
export const AS_SLICED = -1;

/**
 * The quietest level of the windows that any part of [fromMs, toMs] (epoch milliseconds) falls
 * inside, each widened by the margin on both sides, or `AS_SLICED`. Windows repeat every day, or on
 * their days of the week, on the wall clock that is `utcOffsetMinutes` ahead of UTC; a change of
 * offset during the print (daylight saving) is not modelled.
 */
export function levelDuring(
  fromMs: number,
  toMs: number,
  windows: ReadonlyArray<WindowSpan>,
  utcOffsetMinutes: number,
  marginMinutes: number,
): number {
  const a = fromMs + utcOffsetMinutes * MINUTE;
  const b = toMs + utcOffsetMinutes * MINUTE;
  const margin = marginMinutes * MINUTE;
  // A window that started the day before can still be running, hence the extra day on each side.
  const firstDay = Math.floor((a - margin) / DAY) - 1;
  const lastDay = Math.floor((b + margin) / DAY) + 1;
  let level = AS_SLICED;
  for (const w of windows) {
    if (level !== AS_SLICED && w.level >= level) continue;
    for (let day = firstDay; day <= lastDay; day++) {
      if (w.days && !w.days.includes(weekday(day))) continue;
      const start = day * DAY + w.start * MINUTE - margin;
      const end = start + w.length * MINUTE + 2 * margin;
      if (a <= end && b >= start) {
        level = w.level;
        break;
      }
    }
  }
  return level;
}

/** Predicted seconds of a print that is quiet at one level all the way. */
export interface LevelTimes {
  /** Of each layer. */
  quiet: number[];
  /** After the last layer: the printer then lifts and parks quietly too. */
  quietTail: number;
}

/** Predicted seconds of each layer as sliced and at each level of the plan, plus what surrounds the layers. */
export interface LayerTimes {
  /** Seconds from print start to the first layer. */
  lead: number;
  normal: number[];
  /** Seconds after the last layer (end G-code). */
  tail: number;
  /** The quietest first. */
  levels: LevelTimes[];
}

export interface QuietPlan {
  /** Per layer: an index into the levels, or `AS_SLICED`. */
  level: number[];
  /** Predicted seconds of each layer at that level. */
  seconds: number[];
  /** Predicted total seconds of the print under this plan. */
  totalSeconds: number;
}

function secondsAt(times: LayerTimes, layer: number, level: number): number {
  return (level === AS_SLICED ? times.normal[layer] : (times.levels[level] as LevelTimes).quiet[layer]) as number;
}

function planned(times: LayerTimes, level: number[]): QuietPlan {
  const seconds = level.map((at, i) => secondsAt(times, i, at));
  const inLayers = seconds.reduce((sum, one) => sum + one, 0);
  const last = level[level.length - 1] ?? AS_SLICED;
  return { level, seconds, totalSeconds: times.lead + inLayers + (last === AS_SLICED ? times.tail : (times.levels[last] as LevelTimes).quietTail) };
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
  const levels: number[] = [];
  let t = times.lead;
  for (let i = 0; i < times.normal.length; i++) {
    const from = startAtMs + t * 1000;
    const level = levelDuring(from, from + (times.normal[i] as number) * 1000, windows, utcOffsetMinutes, marginMinutes);
    levels.push(level);
    t += secondsAt(times, i, level);
  }
  return planned(times, levels);
}

/** The whole print at the quietest level. */
export function planAllQuiet(times: LayerTimes): QuietPlan {
  return planned(times, times.normal.map(() => 0));
}

export interface AbPlan extends QuietPlan {
  /** `level`: an index into the levels, or `AS_SLICED`. */
  blocks: Array<{ level: number; firstLayer: number; lastLayer: number }>;
}

/** Layers left as sliced before the first A/B block: first layers are slow and not representative. */
export const AB_LEAD_LAYERS = 2;

/** Bounds of an A/B block's length on a long print, seconds of predicted time. */
export const AB_MIN_BLOCK_SECONDS = 90;
export const AB_MAX_BLOCK_SECONDS = 240;

/**
 * Blocks to aim for. The meter compares neighbouring blocks, so its interval narrows with the
 * number of pairs, and it needs at least four. Blocks get shorter on a short print to reach this.
 */
const AB_TARGET_BLOCKS = 20;

/**
 * With several levels to try, each needs its four quiet blocks. They have to fit into a print of
 * half an hour, so blocks differ less in length: the owner's tap at the first layer has to place
 * them then, more than their pattern.
 */
const AB_TARGET_BLOCKS_PER_LEVEL = 10;
const AB_SPREAD_OF_LEVELS = 1.8;

/** Shortest block on any print: the meter discards 8 s on both sides of every switch. */
export const AB_SHORTEST_BLOCK_SECONDS = 50;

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
 * normal. Block lengths come from a fixed uneven sequence, because the meter can also line a
 * recording up with the plan by the pattern of lengths alone, and blocks of one length would
 * fit just as well one block late with normal and quiet swapped. The sequence runs between
 * `AB_MIN_BLOCK_SECONDS` and `AB_MAX_BLOCK_SECONDS`, scaled down on a print too short for
 * `AB_TARGET_BLOCKS` of those. Blocks switch at layer boundaries. Where one layer takes longer
 * than the shortest block, every block would be cut at one layer and come out the same length,
 * so the range is stretched in proportion from the time of the next layer. Layers left over at
 * the end that cannot make a block of their own extend the last block.
 *
 * With several levels the quiet blocks take turns, one round after the other, and each round
 * starts one level further on. So every level comes early, in the middle and late as often as
 * the others, and a room that grows quieter over the night favours none.
 *
 * `packages/core/scripts/ab-study.ts` measures what these numbers do to the meter's answer.
 */
export function planAbTest(times: LayerTimes): AbPlan {
  const n = times.normal.length;
  const count = times.levels.length;
  const level = new Array<number>(n).fill(AS_SLICED);
  const blocks: AbPlan['blocks'] = [];
  const random = seededRandom(AB_SEED);
  const spread = count > 1 ? AB_SPREAD_OF_LEVELS : AB_MAX_BLOCK_SECONDS / AB_MIN_BLOCK_SECONDS;
  let i = Math.min(AB_LEAD_LAYERS, n);
  let available = 0;
  for (let k = i; k < n; k++) {
    const quiet = times.levels.reduce((sum, at) => sum + (at.quiet[k] as number), 0) / count;
    available += ((times.normal[k] as number) + quiet) / 2;
  }
  const target = Math.max(AB_TARGET_BLOCKS, count > 1 ? AB_TARGET_BLOCKS_PER_LEVEL * count : 0);
  const wanted = available / target / ((1 + spread) / 2);
  const shortest = Math.min(AB_MIN_BLOCK_SECONDS, Math.max(AB_SHORTEST_BLOCK_SECONDS, wanted));
  while (i < n) {
    const number = blocks.length;
    const quiets = number >> 1;
    const at = number % 2 === 0 ? AS_SLICED : (quiets + Math.floor(quiets / count)) % count;
    const layerTimes = at === AS_SLICED ? times.normal : (times.levels[at] as LevelTimes).quiet;
    const base = Math.max(shortest, layerTimes[i] as number);
    const aim = base + base * (spread - 1) * random();
    const first = i;
    let duration = 0;
    // Ends on the layer boundary nearest the aim, so that a print with long layers gets blocks of one layer too.
    while (i < n && (duration < shortest || duration + (layerTimes[i] as number) / 2 < aim)) {
      duration += layerTimes[i] as number;
      level[i] = at;
      i++;
    }
    const previous = blocks[blocks.length - 1];
    if (duration < shortest && previous) {
      for (let k = first; k < i; k++) level[k] = previous.level;
      previous.lastLayer = i - 1;
    } else {
      blocks.push({ level: at, firstLayer: first, lastLayer: i - 1 });
    }
  }
  return { ...planned(times, level), blocks };
}
