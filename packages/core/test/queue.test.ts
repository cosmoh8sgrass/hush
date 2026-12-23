import { describe, expect, it } from 'vitest';
import { bestQueue, queueAsGiven } from '../src/queue.js';
import type { QueuedPrint, QueueOptions, StartsOf } from '../src/queue.js';
import { AS_SLICED, levelDuring, parseWindows } from '../src/schedule.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const at = (day: number, hour: number, minute = 0): number => Date.UTC(2026, 11, day, hour, minute);
const NIGHT = [{ start: '22:00', end: '07:00' }];
const windows = parseWindows(NIGHT);
const inNight = (time: number): boolean => levelDuring(time, time, windows, 0, 0) !== AS_SLICED;

/** A print of so many minutes that runs a third slower in the night, with ten loud minutes at its start and, if asked, a pause. */
const print = (minutes: number, pauseAfter?: number): StartsOf => (startAt) => {
  let time = startAt;
  let quietSeconds = 0;
  for (let done = 0; done < minutes; time += MINUTE) {
    const quiet = done > 10 && inNight(time);
    done += quiet ? 0.75 : 1;
    if (quiet) quietSeconds += 60;
  }
  const seconds = (time - startAt) / 1000;
  const pause = pauseAfter === undefined ? [] : [startAt + pauseAfter * MINUTE].filter(inNight);
  return { at: startAt, finish: time, seconds, added: seconds - minutes * 60, quietSeconds, loudStart: inNight(startAt) || inNight(startAt + 10 * MINUTE), nightPauses: pause, loosened: false, late: false, nightToolChanges: 0 };
};

const options = (from: number): QueueOptions => ({ from, quietHours: NIGHT, utcOffsetMinutes: 0, changeMinutes: 15 });
const done = (queue: readonly QueuedPrint[]): number => (queue.at(-1) as QueuedPrint).finish;

function* orders<T>(items: readonly T[]): Generator<T[]> {
  if (items.length < 2) yield [...items];
  for (const [i, first] of items.entries()) if (items.length > 1) for (const rest of orders(items.filter((_, j) => j !== i))) yield [first, ...rest];
}

describe('bestQueue', () => {
  it('prints the long one through the night and the short ones in the day', () => {
    const queue = bestQueue([print(420), print(60), print(90)], options(at(22, 18)));
    expect(queue.map(({ index }) => index)).toEqual([1, 2, 0]);
    // The long one starts at 21:00: an hour at full speed, and the other six at three quarters of it.
    expect(done(queue)).toBe(at(23, 6));
    // Given first it is done at 02:00 and stands on the plate until seven.
    expect(done(queueAsGiven([print(420), print(60), print(90)], options(at(22, 18))))).toBe(at(23, 10));
  });

  it('is done as early as the best of all orders, for any list', () => {
    // A small generator of its own, so that a failure can be run again.
    let seed = 7;
    const random = (most: number): number => ((seed = (seed * 48271) % 2147483647), seed % most);
    for (let run = 0; run < 25; run++) {
      const prints = Array.from({ length: 2 + random(4) }, () => print(15 + random(700), random(4) === 0 ? 5 + random(200) : undefined));
      const setting = options(at(22, 0) + random(24 * 60) * MINUTE);
      const all = [...orders(prints)].map((order) => done(queueAsGiven(order, setting)));
      const queue = bestQueue(prints, setting);
      expect(done(queue)).toBe(Math.min(...all));
      expect(queue.map(({ index }) => index).sort()).toEqual(prints.map((_, i) => i));
    }
  });

  it('lets nobody change a plate and no start routine run in the quiet hours', () => {
    const queue = bestQueue([print(200), print(200), print(200), print(30, 20)], options(at(22, 17)));
    let free = at(22, 17);
    for (const { ready, at: start, finish, loudStart, nightPauses } of queue) {
      expect(ready).toBeGreaterThanOrEqual(free);
      // From the minute the plate is changed on, somebody is up.
      if (free !== at(22, 17)) expect(inNight(ready - 15 * MINUTE + 1)).toBe(false);
      expect(start).toBeGreaterThanOrEqual(ready);
      expect(loudStart).toBe(false);
      expect(nightPauses).toEqual([]);
      free = finish + 15 * MINUTE;
    }
  });

  it('keeps the order that was given when no other is done sooner', () => {
    expect(bestQueue([print(60), print(60), print(60)], options(at(22, 9))).map(({ index }) => index)).toEqual([0, 1, 2]);
  });

  it('answers for twelve prints before anyone wonders whether it still works', () => {
    const began = performance.now();
    expect(bestQueue(Array.from({ length: 12 }, (_, i) => print(40 + 37 * i)), options(at(22, 15)))).toHaveLength(12);
    expect(performance.now() - began).toBeLessThan(10_000);
  });

  it('takes the first start when the quiet hours never end', () => {
    const always = { ...options(at(22, 9)), quietHours: [{ start: '00:00', end: '12:00' }, { start: '12:00', end: '00:00' }] };
    expect(bestQueue([(startAt) => ({ ...print(60)(startAt), loudStart: true })], always)[0]?.at).toBe(at(22, 9));
  });
});
