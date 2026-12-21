import { describe, expect, it } from 'vitest';
import { parseWindows, planAbTest, planAllQuiet, planQuietHours, touchesQuiet } from '../src/schedule.js';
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
  /** Layers of 60 s as sliced and 100 s when quiet. */
  const short = (count: number): LayerTimes => ({ lead: 300, normal: new Array<number>(count).fill(60), quiet: new Array<number>(count).fill(100), tail: 20 });

  it('leaves the first two layers alone, then alternates blocks of at least the block length, normal first', () => {
    const plan = planAbTest(short(10), 90);
    expect(plan.blocks).toEqual([
      { quiet: false, firstLayer: 2, lastLayer: 3 },
      { quiet: true, firstLayer: 4, lastLayer: 4 },
      { quiet: false, firstLayer: 5, lastLayer: 6 },
      { quiet: true, firstLayer: 7, lastLayer: 7 },
      { quiet: false, firstLayer: 8, lastLayer: 9 },
    ]);
    expect(quietIndices(plan.quiet)).toEqual([4, 7]);
    expect(plan.totalSeconds).toBe(300 + 8 * 60 + 2 * 100 + 20);
  });

  it('adds leftover layers that cannot fill a block to the block before them', () => {
    const plan = planAbTest(short(9), 90);
    expect(plan.blocks[plan.blocks.length - 1]).toEqual({ quiet: true, firstLayer: 7, lastLayer: 8 });
    expect(quietIndices(plan.quiet)).toEqual([4, 7, 8]);
  });

  it('makes every block last at least the block length, except a single block that is all there is', () => {
    const plan = planAbTest(short(40), 250);
    for (const block of plan.blocks) {
      const seconds = (block.lastLayer - block.firstLayer + 1) * (block.quiet ? 100 : 60);
      expect(seconds).toBeGreaterThanOrEqual(250);
    }
    expect(plan.blocks.map((b) => b.quiet).slice(0, 4)).toEqual([false, true, false, true]);
    expect(planAbTest(short(3), 90).blocks).toEqual([{ quiet: false, firstLayer: 2, lastLayer: 2 }]);
  });

  it('has no blocks when the print has only the lead-in layers', () => {
    const plan = planAbTest(short(2), 90);
    expect(plan.blocks).toEqual([]);
    expect(plan.quiet).toEqual([false, false]);
  });
});
