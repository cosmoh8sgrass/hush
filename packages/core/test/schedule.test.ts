import { describe, expect, it } from 'vitest';
import {
  AB_LEAD_LAYERS,
  AB_MAX_BLOCK_SECONDS,
  AB_MIN_BLOCK_SECONDS,
  AB_SHORTEST_BLOCK_SECONDS,
  parseWindows,
  planAbTest,
  planAllQuiet,
  planQuietHours,
  touchesQuiet,
} from '../src/schedule.js';
import type { LayerTimes } from '../src/schedule.js';

const IST = 330;
/** Epoch milliseconds of a wall-clock time in India on 21 December 2026 (or `day`). */
function ist(hours: number, minutes = 0, day = 21): number {
  return Date.UTC(2026, 11, day, hours, minutes) - IST * 60_000;
}

/** `count` layers of 10 minutes as sliced and 25 minutes when quiet, after a 5-minute start block. */
function times(count: number): LayerTimes {
  return { lead: 300, normal: new Array<number>(count).fill(600), quiet: new Array<number>(count).fill(1500), tail: 20 };
}

function quietIndices(flags: boolean[]): number[] {
  return flags.flatMap((q, i) => (q ? [i] : []));
}

function range(from: number, to: number): number[] {
  const out: number[] = [];
  for (let i = from; i <= to; i++) out.push(i);
  return out;
}

describe('parseWindows', () => {
  it('reads a window inside one day', () => {
    expect(parseWindows([{ start: '13:00', end: '14:30' }])).toEqual([{ start: 780, length: 90 }]);
  });

  it('wraps a window whose end is earlier than its start over midnight', () => {
    expect(parseWindows([{ start: '22:00', end: '07:00' }])).toEqual([{ start: 1320, length: 540 }]);
  });

  it('takes equal start and end as the whole day, and 24:00 as the end of the day', () => {
    expect(parseWindows([{ start: '08:00', end: '08:00' }])).toEqual([{ start: 480, length: 1440 }]);
    expect(parseWindows([{ start: '22:00', end: '24:00' }])).toEqual([{ start: 1320, length: 120 }]);
  });

  it('rejects anything that is not a time of day', () => {
    for (const bad of ['25:00', '7', '12:60', 'ten', '24:30', '']) {
      expect(() => parseWindows([{ start: bad, end: '07:00' }])).toThrow(RangeError);
      expect(() => parseWindows([{ start: '22:00', end: bad }])).toThrow(RangeError);
    }
  });
});

describe('touchesQuiet', () => {
  const night = parseWindows([{ start: '22:00', end: '07:00' }]);

  it('is false before the window and true once any part of the span is inside', () => {
    expect(touchesQuiet(ist(21, 0), ist(21, 30), night, IST, 0)).toBe(false);
    expect(touchesQuiet(ist(21, 50), ist(22, 10), night, IST, 0)).toBe(true);
    expect(touchesQuiet(ist(23, 0), ist(23, 10), night, IST, 0)).toBe(true);
    expect(touchesQuiet(ist(20, 0), ist(9, 0, 22), night, IST, 0)).toBe(true);
  });

  it('follows the window over midnight and stops at its end', () => {
    expect(touchesQuiet(ist(2, 0, 22), ist(2, 10, 22), night, IST, 0)).toBe(true);
    expect(touchesQuiet(ist(6, 55, 22), ist(7, 5, 22), night, IST, 0)).toBe(true);
    expect(touchesQuiet(ist(7, 1, 22), ist(8, 0, 22), night, IST, 0)).toBe(false);
  });

  it('applies on every day of a long print', () => {
    expect(touchesQuiet(ist(23, 0, 24), ist(23, 5, 24), night, IST, 0)).toBe(true);
    expect(touchesQuiet(ist(12, 0, 24), ist(12, 5, 24), night, IST, 0)).toBe(false);
  });

  it('widens the window by the margin on both sides', () => {
    expect(touchesQuiet(ist(21, 30), ist(21, 49), night, IST, 10)).toBe(false);
    expect(touchesQuiet(ist(21, 45), ist(21, 55), night, IST, 10)).toBe(true);
    expect(touchesQuiet(ist(7, 5, 22), ist(7, 20, 22), night, IST, 10)).toBe(true);
    expect(touchesQuiet(ist(7, 11, 22), ist(7, 30, 22), night, IST, 10)).toBe(false);
  });

  it('reads the window on the wall clock of the given UTC offset', () => {
    const instant = Date.UTC(2026, 11, 21, 17, 0);
    // 17:00 UTC is 22:30 in India and 18:00 in Berlin.
    expect(touchesQuiet(instant, instant + 60_000, night, IST, 0)).toBe(true);
    expect(touchesQuiet(instant, instant + 60_000, night, 60, 0)).toBe(false);
  });
});

describe('planQuietHours', () => {
  const night = parseWindows([{ start: '22:00', end: '07:00' }]);

  it('goes quiet at the first layer that reaches a window wrapping midnight, and back to normal after it', () => {
    // Layers start at 21:05 and take 10 minutes; layer 5 (21:55 to 22:05) is the first to touch 22:00.
    // Quiet layers take 25 minutes: layer 26 starts at 06:40, layer 27 at 07:05.
    const plan = planQuietHours(times(40), ist(21, 0), night, IST, 0);
    expect(quietIndices(plan.quiet)).toEqual(range(5, 26));
    expect(plan.totalSeconds).toBe(300 + 18 * 600 + 22 * 1500 + 20);
  });

  it('is quiet from the first layer when the print starts inside a window', () => {
    const plan = planQuietHours(times(6), ist(23, 0), night, IST, 0);
    expect(plan.quiet).toEqual([true, true, true, true, true, true]);
    expect(plan.totalSeconds).toBe(300 + 6 * 1500 + 20);
  });

  it('starts earlier and ends later with a margin', () => {
    // 10 minutes of margin: layer 4 (21:45 to 21:55) touches 21:50, and layer 27 (from 07:05) is inside 07:10.
    const plan = planQuietHours(times(40), ist(21, 0), night, IST, 10);
    expect(quietIndices(plan.quiet)).toEqual(range(4, 26));
    const plan2 = planQuietHours(times(40), ist(21, 10), night, IST, 10);
    // Starting 10 minutes later: layer 3 (21:45 to 21:55) goes quiet, and layer 25 (06:45 to 07:10) is the last one in.
    expect(quietIndices(plan2.quiet)).toEqual(range(3, 25));
  });

  it('handles two windows in one print', () => {
    const windows = parseWindows([
      { start: '13:00', end: '14:00' },
      { start: '22:00', end: '07:00' },
    ]);
    // Start 12:30, layers from 12:35. Layer 2 (12:55 to 13:05) is the first in the nap window; quiet layers
    // 2 and 3 run to 13:45, layer 4 (13:45 to 13:55 as sliced) is still inside, layer 5 starts at 14:10.
    const plan = planQuietHours(times(60), ist(12, 30), windows, IST, 0);
    const quiet = quietIndices(plan.quiet);
    expect(quiet.slice(0, 3)).toEqual([2, 3, 4]);
    // From 14:10 layers take 10 minutes again. Layer 51 (21:50 to 22:00) ends at the instant the
    // night window opens, which counts as touching it.
    expect(quiet[3]).toBe(51);
    expect(quiet.slice(3)).toEqual(range(51, 59));
  });

  it('leaves everything as sliced when the quiet hours never overlap the print', () => {
    const plan = planQuietHours(times(12), ist(9, 0), parseWindows([{ start: '02:00', end: '05:00' }]), IST, 10);
    expect(plan.quiet.some(Boolean)).toBe(false);
    expect(plan.totalSeconds).toBe(300 + 12 * 600 + 20);
  });

  it('treats a whole-day window as every layer', () => {
    const plan = planQuietHours(times(5), ist(9, 0), parseWindows([{ start: '00:00', end: '00:00' }]), IST, 0);
    expect(plan.quiet.every(Boolean)).toBe(true);
    expect(plan.totalSeconds).toBe(planAllQuiet(times(5)).totalSeconds);
  });
});

describe('planAbTest', () => {
  /** `count` layers of `normal` seconds as sliced and `quiet` seconds when quiet. */
  const layers = (count: number, normal: number, quiet: number): LayerTimes => ({
    lead: 300,
    normal: new Array<number>(count).fill(normal),
    quiet: new Array<number>(count).fill(quiet),
    tail: 20,
  });
  const seconds = (t: LayerTimes, b: { quiet: boolean; firstLayer: number; lastLayer: number }): number => {
    let sum = 0;
    for (let i = b.firstLayer; i <= b.lastLayer; i++) sum += (b.quiet ? t.quiet[i] : t.normal[i]) as number;
    return sum;
  };

  it('leaves the first two layers alone, then alternates blocks of about 90 to 240 seconds on a long print, normal first', () => {
    const t = layers(300, 20, 30);
    const plan = planAbTest(t);
    expect(plan.blocks[0]?.firstLayer).toBe(AB_LEAD_LAYERS);
    expect(plan.quiet.slice(0, AB_LEAD_LAYERS)).toEqual([false, false]);
    plan.blocks.forEach((b, i) => {
      expect(b.quiet).toBe(i % 2 === 1);
      expect(seconds(t, b)).toBeGreaterThanOrEqual(AB_MIN_BLOCK_SECONDS);
      // A block closes on the layer boundary nearest its aim.
      expect(seconds(t, b)).toBeLessThanOrEqual(AB_MAX_BLOCK_SECONDS + (b.quiet ? 15 : 10));
      const next = plan.blocks[i + 1];
      if (next) expect(next.firstLayer).toBe(b.lastLayer + 1);
      for (let k = b.firstLayer; k <= b.lastLayer; k++) expect(plan.quiet[k]).toBe(b.quiet);
    });
    expect(plan.blocks[plan.blocks.length - 1]?.lastLayer).toBe(299);
    expect(plan.blocks.length).toBeGreaterThanOrEqual(16);
    let total = t.lead + t.tail;
    plan.quiet.forEach((q, k) => (total += (q ? t.quiet[k] : t.normal[k]) as number));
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
    t.quiet[11] = 20;
    const plan = planAbTest(t);
    const last = plan.blocks[plan.blocks.length - 1]!;
    expect(last.lastLayer).toBe(11);
    expect(seconds(t, last)).toBeGreaterThanOrEqual(AB_SHORTEST_BLOCK_SECONDS);
    expect(plan.quiet[11]).toBe(last.quiet);
  });

  it('makes a single short block when that is all there is, and none when the print has only the lead-in layers', () => {
    expect(planAbTest(layers(3, 60, 100)).blocks).toEqual([{ quiet: false, firstLayer: 2, lastLayer: 2 }]);
    const plan = planAbTest(layers(2, 60, 100));
    expect(plan.blocks).toEqual([]);
    expect(plan.quiet).toEqual([false, false]);
  });
});
