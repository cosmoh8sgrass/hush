import { describe, expect, it } from 'vitest';
import {
  AS_SLICED,
  AB_LEAD_LAYERS,
  AB_MAX_BLOCK_SECONDS,
  AB_MIN_BLOCK_SECONDS,
  AB_SHORTEST_BLOCK_SECONDS,
  levelDuring,
  parseWindows,
  planAbTest,
  planAllQuiet,
  planQuietHours,
} from '../src/schedule.js';
import { readQuietHours, windowsOf } from '../src/hours.js';
import type { LayerTimes, QuietPlan } from '../src/schedule.js';

const IST = 330;
/** Epoch milliseconds of a wall-clock time in India on 21 December 2026 (or `day`). */
function ist(hours: number, minutes = 0, day = 21): number {
  return Date.UTC(2026, 11, day, hours, minutes) - IST * 60_000;
}

/** `count` layers of 10 minutes as sliced and 25 minutes when quiet, after a 5-minute start block. */
function times(count: number): LayerTimes {
  return { lead: 300, normal: new Array<number>(count).fill(600), levels: [{ quiet: new Array<number>(count).fill(1500), quietTail: 30 }], tail: 20 };
}

function quietIndices({ level }: QuietPlan): number[] {
  return level.flatMap((at, i) => (at === AS_SLICED ? [] : [i]));
}

function range(from: number, to: number): number[] {
  const out: number[] = [];
  for (let i = from; i <= to; i++) out.push(i);
  return out;
}

describe('parseWindows', () => {
  it('reads a window inside one day', () => {
    expect(parseWindows([{ start: '13:00', end: '14:30' }])).toEqual([{ start: 780, length: 90, level: 0 }]);
  });

  it('wraps a window whose end is earlier than its start over midnight', () => {
    expect(parseWindows([{ start: '22:00', end: '07:00' }])).toEqual([{ start: 1320, length: 540, level: 0 }]);
  });

  it('takes equal start and end as the whole day, and 24:00 as the end of the day', () => {
    expect(parseWindows([{ start: '08:00', end: '08:00' }])).toEqual([{ start: 480, length: 1440, level: 0 }]);
    expect(parseWindows([{ start: '22:00', end: '24:00' }])).toEqual([{ start: 1320, length: 120, level: 0 }]);
  });

  it('rejects anything that is not a time of day', () => {
    for (const bad of ['25:00', '7', '12:60', 'ten', '24:30', '']) {
      expect(() => parseWindows([{ start: bad, end: '07:00' }])).toThrow(RangeError);
      expect(() => parseWindows([{ start: '22:00', end: bad }])).toThrow(RangeError);
    }
  });
});

describe('levelDuring', () => {
  const night = parseWindows([{ start: '22:00', end: '07:00' }]);

  it('keeps the hours of a day to the nights that start on it', () => {
    // 21 December 2026 is a Monday, so the 25th is a Friday and the 27th a Sunday.
    const hours = parseWindows(windowsOf(readQuietHours('22:00-07:00 fri-sat 23:00-09:00 sun off')));
    const at = (day: number, hour: number, minute = 0): boolean => levelDuring(ist(hour, minute, day), ist(hour, minute, day), hours, IST, 0) !== AS_SLICED;
    expect([at(24, 22, 30), at(25, 6, 30), at(25, 8)]).toEqual([true, true, false]);
    expect([at(25, 22, 30), at(25, 23, 30), at(26, 8), at(27, 8)]).toEqual([false, true, true, true]);
    expect([at(27, 22, 30), at(28, 6, 30), at(28, 22, 30)]).toEqual([false, false, true]);
    // The day is the one on the owner's clock: 23:30 in India is still 18:00 of the day before in UTC, 00:30 is not.
    expect(at(26, 0, 30)).toBe(true);
    expect(at(28, 0, 30)).toBe(false);
  });

  it('is as sliced before the window and quiet once any part of the span is inside', () => {
    expect(levelDuring(ist(21, 0), ist(21, 30), night, IST, 0)).toBe(AS_SLICED);
    expect(levelDuring(ist(21, 50), ist(22, 10), night, IST, 0)).toBe(0);
    expect(levelDuring(ist(23, 0), ist(23, 10), night, IST, 0)).toBe(0);
    expect(levelDuring(ist(20, 0), ist(9, 0, 22), night, IST, 0)).toBe(0);
  });

  it('follows the window over midnight and stops at its end', () => {
    expect(levelDuring(ist(2, 0, 22), ist(2, 10, 22), night, IST, 0)).toBe(0);
    expect(levelDuring(ist(6, 55, 22), ist(7, 5, 22), night, IST, 0)).toBe(0);
    expect(levelDuring(ist(7, 1, 22), ist(8, 0, 22), night, IST, 0)).toBe(AS_SLICED);
  });

  it('applies on every day of a long print', () => {
    expect(levelDuring(ist(23, 0, 24), ist(23, 5, 24), night, IST, 0)).toBe(0);
    expect(levelDuring(ist(12, 0, 24), ist(12, 5, 24), night, IST, 0)).toBe(AS_SLICED);
  });

  it('widens the window by the margin on both sides', () => {
    expect(levelDuring(ist(21, 30), ist(21, 49), night, IST, 10)).toBe(AS_SLICED);
    expect(levelDuring(ist(21, 45), ist(21, 55), night, IST, 10)).toBe(0);
    expect(levelDuring(ist(7, 5, 22), ist(7, 20, 22), night, IST, 10)).toBe(0);
    expect(levelDuring(ist(7, 11, 22), ist(7, 30, 22), night, IST, 10)).toBe(AS_SLICED);
  });

  it('reads the window on the wall clock of the given UTC offset', () => {
    const instant = Date.UTC(2026, 11, 21, 17, 0);
    // 17:00 UTC is 22:30 in India and 18:00 in Berlin.
    expect(levelDuring(instant, instant + 60_000, night, IST, 0)).toBe(0);
    expect(levelDuring(instant, instant + 60_000, night, 60, 0)).toBe(AS_SLICED);
  });

  it('gives the quietest level where windows meet or overlap', () => {
    const windows = parseWindows([{ start: '20:00', end: '22:00', level: 'evening' }, { start: '22:00', end: '07:00' }], (w) => (w.level === 'evening' ? 1 : 0));
    expect(levelDuring(ist(20, 30), ist(20, 40), windows, IST, 10)).toBe(1);
    expect(levelDuring(ist(21, 45), ist(21, 55), windows, IST, 10)).toBe(0);
    expect(levelDuring(ist(21, 45), ist(21, 55), [...windows].reverse(), IST, 10)).toBe(0);
    expect(levelDuring(ist(23, 0), ist(23, 5), windows, IST, 10)).toBe(0);
  });
});

describe('planQuietHours', () => {
  const night = parseWindows([{ start: '22:00', end: '07:00' }]);

  it('goes quiet at the first layer that reaches a window wrapping midnight, and back to normal after it', () => {
    // Layers start at 21:05 and take 10 minutes; layer 5 (21:55 to 22:05) is the first to touch 22:00.
    // Quiet layers take 25 minutes: layer 26 starts at 06:40, layer 27 at 07:05.
    const plan = planQuietHours(times(40), ist(21, 0), night, IST, 0);
    expect(quietIndices(plan)).toEqual(range(5, 26));
    expect(plan.totalSeconds).toBe(300 + 18 * 600 + 22 * 1500 + 20);
  });

  it('is quiet from the first layer when the print starts inside a window', () => {
    const plan = planQuietHours(times(6), ist(23, 0), night, IST, 0);
    expect(plan.level).toEqual([0, 0, 0, 0, 0, 0]);
    // It ends quietly too, and that takes 10 seconds longer.
    expect(plan.totalSeconds).toBe(300 + 6 * 1500 + 30);
  });

  it('starts earlier and ends later with a margin', () => {
    // 10 minutes of margin: layer 4 (21:45 to 21:55) touches 21:50, and layer 27 (from 07:05) is inside 07:10.
    const plan = planQuietHours(times(40), ist(21, 0), night, IST, 10);
    expect(quietIndices(plan)).toEqual(range(4, 26));
    const plan2 = planQuietHours(times(40), ist(21, 10), night, IST, 10);
    // Starting 10 minutes later: layer 3 (21:45 to 21:55) goes quiet, and layer 25 (06:45 to 07:10) is the last one in.
    expect(quietIndices(plan2)).toEqual(range(3, 25));
  });

  it('handles two windows in one print', () => {
    const windows = parseWindows([
      { start: '13:00', end: '14:00' },
      { start: '22:00', end: '07:00' },
    ]);
    // Start 12:30, layers from 12:35. Layer 2 (12:55 to 13:05) is the first in the nap window; quiet layers
    // 2 and 3 run to 13:45, layer 4 (13:45 to 13:55 as sliced) is still inside, layer 5 starts at 14:10.
    const plan = planQuietHours(times(60), ist(12, 30), windows, IST, 0);
    const quiet = quietIndices(plan);
    expect(quiet.slice(0, 3)).toEqual([2, 3, 4]);
    // From 14:10 layers take 10 minutes again. Layer 51 (21:50 to 22:00) ends at the instant the
    // night window opens, which counts as touching it.
    expect(quiet[3]).toBe(51);
    expect(quiet.slice(3)).toEqual(range(51, 59));
  });

  it('runs each window at its own level, and the clock at the times of that level', () => {
    const t = times(40);
    t.levels.push({ quiet: new Array<number>(40).fill(900), quietTail: 25 });
    const windows = parseWindows([{ start: '20:00', end: '22:00', level: 'evening' }, { start: '22:00', end: '07:00' }], (w) => (w.level === 'evening' ? 1 : 0));
    // Layers from 19:35: two as sliced, the third (19:55 to 20:05) touches 20:00. Layers of 15 minutes
    // at the first level bring the eighth to 21:55 (10 minutes as sliced), where the night begins.
    const plan = planQuietHours(t, ist(19, 30), windows, IST, 0);
    expect(plan.level.slice(0, 12)).toEqual([AS_SLICED, AS_SLICED, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0]);
    expect(plan.seconds.slice(0, 12)).toEqual([600, 600, 900, 900, 900, 900, 900, 900, 900, 900, 1500, 1500]);
  });

  it('leaves everything as sliced when the quiet hours never overlap the print', () => {
    const plan = planQuietHours(times(12), ist(9, 0), parseWindows([{ start: '02:00', end: '05:00' }]), IST, 10);
    expect(quietIndices(plan)).toEqual([]);
    expect(plan.totalSeconds).toBe(300 + 12 * 600 + 20);
  });

  it('treats a whole-day window as every layer', () => {
    const plan = planQuietHours(times(5), ist(9, 0), parseWindows([{ start: '00:00', end: '00:00' }]), IST, 0);
    expect(plan.level).toEqual([0, 0, 0, 0, 0]);
    expect(plan.totalSeconds).toBe(planAllQuiet(times(5)).totalSeconds);
  });
});

describe('planAbTest', () => {
  /** `count` layers of `normal` seconds as sliced and `quiet` seconds when quiet. */
  const layers = (count: number, normal: number, quiet: number): LayerTimes => ({
    lead: 300,
    normal: new Array<number>(count).fill(normal),
    levels: [{ quiet: new Array<number>(count).fill(quiet), quietTail: 20 }],
    tail: 20,
  });
  const seconds = (t: LayerTimes, b: { level: number; firstLayer: number; lastLayer: number }): number => {
    let sum = 0;
    for (let i = b.firstLayer; i <= b.lastLayer; i++) sum += (b.level === AS_SLICED ? t.normal[i] : t.levels[b.level]!.quiet[i]) as number;
    return sum;
  };

  it('leaves the first two layers alone, then alternates blocks of about 90 to 240 seconds on a long print, normal first', () => {
    const t = layers(300, 20, 30);
    const plan = planAbTest(t);
    expect(plan.blocks[0]?.firstLayer).toBe(AB_LEAD_LAYERS);
    expect(plan.level.slice(0, AB_LEAD_LAYERS)).toEqual([AS_SLICED, AS_SLICED]);
    plan.blocks.forEach((b, i) => {
      expect(b.level).toBe(i % 2 === 1 ? 0 : AS_SLICED);
      expect(seconds(t, b)).toBeGreaterThanOrEqual(AB_MIN_BLOCK_SECONDS);
      // A block closes on the layer boundary nearest its aim.
      expect(seconds(t, b)).toBeLessThanOrEqual(AB_MAX_BLOCK_SECONDS + (b.level === AS_SLICED ? 10 : 15));
      const next = plan.blocks[i + 1];
      if (next) expect(next.firstLayer).toBe(b.lastLayer + 1);
      for (let k = b.firstLayer; k <= b.lastLayer; k++) expect(plan.level[k]).toBe(b.level);
    });
    expect(plan.blocks[plan.blocks.length - 1]?.lastLayer).toBe(299);
    expect(plan.blocks.length).toBeGreaterThanOrEqual(16);
    let total = t.lead + t.tail;
    plan.level.forEach((at, k) => (total += (at === 0 ? t.levels[0]!.quiet[k] : t.normal[k]) as number));
    expect(plan.totalSeconds).toBe(total);
  });

  it('shortens the blocks on a short print, so an 18-minute one still gives the meter its four pairs', () => {
    const t = layers(130, 8, 10);
    const plan = planAbTest(t);
    expect(plan.blocks.length).toBeGreaterThanOrEqual(10);
    // The last block may take leftovers, so only its lower bound holds.
    for (const b of plan.blocks) expect(seconds(t, b)).toBeGreaterThanOrEqual(AB_SHORTEST_BLOCK_SECONDS);
  });

  it('draws uneven block lengths from a fixed sequence, so the same file always gets the same plan', () => {
    const t = layers(1000, 3, 3);
    const plan = planAbTest(t);
    expect(planAbTest(t)).toEqual(plan);
    const lengths = plan.blocks.slice(0, -1).map((b) => seconds(t, b));
    expect(Math.max(...lengths) / Math.min(...lengths)).toBeGreaterThan(1.8);
    expect(new Set(lengths).size).toBeGreaterThan(lengths.length / 2);
  });

  it('uses blocks of one, two and three layers when a layer outlasts the shortest block, so blocks still differ in length', () => {
    const t = layers(60, 100, 130);
    const plan = planAbTest(t);
    const counts = plan.blocks.slice(0, -1).map((b) => b.lastLayer - b.firstLayer + 1);
    expect(new Set(counts)).toEqual(new Set([1, 2, 3]));
    expect(plan.blocks.length).toBeGreaterThanOrEqual(24);
  });

  it('adds leftover layers that cannot make a block of their own to the block before them', () => {
    // After the lead-in, a block of 60 s layers, then 20 s left over at the end.
    const t = layers(12, 60, 60);
    t.normal[11] = 20;
    t.levels[0]!.quiet[11] = 20;
    const plan = planAbTest(t);
    const last = plan.blocks[plan.blocks.length - 1]!;
    expect(last.lastLayer).toBe(11);
    expect(seconds(t, last)).toBeGreaterThanOrEqual(AB_SHORTEST_BLOCK_SECONDS);
    expect(plan.level[11]).toBe(last.level);
  });

  it('gives three levels four quiet blocks each in a print of half an hour, spread evenly from start to end', () => {
    const t = layers(130, 13, 21);
    t.levels = [21, 16.5, 14].map((quiet) => ({ quiet: new Array<number>(130).fill(quiet), quietTail: 20 }));
    const plan = planAbTest(t);
    const quiet = plan.blocks.filter((b) => b.level !== AS_SLICED);
    plan.blocks.forEach((b, i) => expect(b.level === AS_SLICED).toBe(i % 2 === 0));
    for (const b of plan.blocks) {
      expect(seconds(t, b)).toBeGreaterThanOrEqual(AB_SHORTEST_BLOCK_SECONDS);
      for (let k = b.firstLayer; k <= b.lastLayer; k++) expect(plan.level[k]).toBe(b.level);
    }
    expect(quiet.slice(0, 9).map((b) => b.level)).toEqual([0, 1, 2, 1, 2, 0, 2, 0, 1]);
    for (const level of [0, 1, 2]) expect(quiet.filter((b) => b.level === level).length).toBeGreaterThanOrEqual(4);
  });

  it('makes a single short block when that is all there is, and none when the print has only the lead-in layers', () => {
    expect(planAbTest(layers(3, 60, 100)).blocks).toEqual([{ level: AS_SLICED, firstLayer: 2, lastLayer: 2 }]);
    const plan = planAbTest(layers(2, 60, 100));
    expect(plan.blocks).toEqual([]);
    expect(plan.level).toEqual([AS_SLICED, AS_SLICED]);
  });
});
