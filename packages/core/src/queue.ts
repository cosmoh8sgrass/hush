/**
 * An order for several prints on one printer. Somebody has to take a finished print off the plate
 * and start the next one, and nobody does that in the quiet hours. So the order decides how long
 * the printer stands still: a long print belongs into the night, the short ones into the day.
 */
import { AS_SLICED, levelDuring, parseWindows } from './schedule.js';
import { bestStart } from './starts.js';
import type { Start } from './starts.js';
import type { QuietWindow } from './types.js';

/** What a print does when it is started at a time. */
export type StartsOf = (startAt: number) => Start;

export interface QueuedPrint extends Start {
  /** Its place in the list that was given. */
  index: number;
  /** When the plate is free and its owner is up: the first moment it could be started. */
  ready: number;
}

export interface QueueOptions {
  /** The printer is free and somebody is there. Epoch milliseconds. */
  from: number;
  quietHours: readonly QuietWindow[];
  utcOffsetMinutes: number;
  /** From the end of one print to the start of the next, when somebody is up. */
  changeMinutes: number;
}

/** The work doubles with every print. */
export const MOST_QUEUED = 12;

const MINUTE = 60_000;
const STEP = 5 * MINUTE;
const DAY = 24 * 60 * MINUTE;

/** The end of the quiet hours that `at` falls into, or `at` itself. */
export function firstUp(at: number, { quietHours, utcOffsetMinutes }: Pick<QueueOptions, 'quietHours' | 'utcOffsetMinutes'>): number {
  const windows = parseWindows(quietHours);
  const last = at + 7 * DAY;
  let time = at;
  // The quiet hours end on the minute, and somebody is up from that minute on.
  const quiet = (moment: number): boolean => levelDuring(moment + 1, moment + 1, windows, utcOffsetMinutes, 0) !== AS_SLICED;
  while (time < last && quiet(time)) time = Math.floor(time / STEP) * STEP + STEP;
  return time;
}

class Bench {
  private readonly known = new Map<string, QueuedPrint>();

  constructor(
    private readonly prints: readonly StartsOf[],
    private readonly options: QueueOptions,
  ) {}

  /** On a whole minute: the time the owner reads is the time the file is made for. */
  ready(finish: number): number {
    return Math.ceil((firstUp(finish, this.options) + this.options.changeMinutes * MINUTE) / MINUTE) * MINUTE;
  }

  /** The start of a print that is done first, from `ready` on. */
  next(index: number, ready: number): QueuedPrint {
    const key = `${index} ${ready}`;
    let queued = this.known.get(key);
    if (!queued) this.known.set(key, (queued = { ...this.look(this.prints[index] as StartsOf, ready), index, ready }));
    return queued;
  }

  private look(startAt: StartsOf, ready: number): Start {
    const tried: Start[] = [];
    let best: Start | null = null;
    for (let at = ready; at <= ready + DAY; at = Math.floor(at / STEP) * STEP + STEP) {
      const start = startAt(at);
      // As sliced is the least it takes, so no later start can be done sooner than this one.
      if (best !== null && best.nightPauses.length === 0 && at + (start.seconds - start.added) * 1000 >= best.finish) break;
      tried.push(start);
      if (!start.loudStart) best = bestStart(tried);
    }
    // Quiet hours around the clock leave no good start, only a first one.
    return best ?? (tried[0] as Start);
  }
}

/** The prints one after the other, in the order they are given. */
export function queueAsGiven(prints: readonly StartsOf[], options: QueueOptions): QueuedPrint[] {
  const bench = new Bench(prints, options);
  const queue: QueuedPrint[] = [];
  let ready = options.from;
  prints.forEach((_, index) => {
    const queued = bench.next(index, ready);
    queue.push(queued);
    ready = bench.ready(queued.finish);
  });
  return queue;
}

/**
 * The order in which everything is done first; the given one among equals. A print that starts
 * later is never done sooner, because it could have waited. So for each group of prints only the
 * order that is done first can be the beginning of the best one, and the others need no look.
 */
export function bestQueue(prints: readonly StartsOf[], options: QueueOptions): QueuedPrint[] {
  if (prints.length > MOST_QUEUED) throw new RangeError(`At most ${MOST_QUEUED} prints can be put in order.`);
  if (prints.length === 0) return [];
  const bench = new Bench(prints, options);
  const all = (1 << prints.length) - 1;
  /** By group, one bit for each print: its last print, in the best order of the group. */
  const last: Array<QueuedPrint | undefined> = new Array(all + 1);
  for (let group = 1; group <= all; group++) {
    for (let index = prints.length - 1; index >= 0; index--) {
      if (!(group & (1 << index))) continue;
      const before = group & ~(1 << index);
      const ready = before === 0 ? options.from : bench.ready((last[before] as QueuedPrint).finish);
      const queued = bench.next(index, ready);
      const best = last[group];
      if (!best || queued.finish < best.finish) last[group] = queued;
    }
  }
  const queue: QueuedPrint[] = [];
  for (let group = all; group !== 0; ) {
    const queued = last[group] as QueuedPrint;
    queue.unshift(queued);
    group &= ~(1 << queued.index);
  }
  return queue;
}
