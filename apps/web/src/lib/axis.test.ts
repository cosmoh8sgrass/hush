import { describe, expect, it } from 'vitest';
import { fitAxis, keepDay, moveEdge, moveJoinedEdge, nearOccurrences, nextOccurrence, shareAt, snap, stepOf, timeAt } from './axis';

const at = (day: number, hour: number, minute = 0): number => Date.UTC(2026, 11, day, hour, minute);
const HOUR = 3600_000;
const NIGHT = { start: '22:00', end: '07:00' };
const base = { utcOffsetMinutes: 0, left: 0, right: 0 };

describe('fitAxis', () => {
  it('spans the print, and leaves the asked room at each side', () => {
    const axis = fitAxis({ ...base, startAt: at(22, 12), ends: [at(22, 14), at(22, 15)], windows: [], left: 0.1, right: 0.2 });
    expect(shareAt(axis, at(22, 12))).toBeCloseTo(0.1);
    expect(shareAt(axis, at(22, 15))).toBeCloseTo(0.8);
  });

  it('reaches the end of the next quiet hours when the print is over long before them', () => {
    expect(fitAxis({ ...base, startAt: at(22, 12), ends: [at(22, 13)], windows: [NIGHT] })).toEqual({ from: at(22, 12), to: at(23, 7) });
  });

  it('goes back to the beginning of quiet hours that are already on', () => {
    expect(fitAxis({ ...base, startAt: at(23, 1), ends: [at(23, 9)], windows: [NIGHT] })).toEqual({ from: at(22, 22), to: at(23, 9) });
  });

  it('gives a print of three minutes an axis with room', () => {
    const axis = fitAxis({ ...base, startAt: at(22, 12), ends: [at(22, 12, 3)], windows: [] });
    expect(axis.to - axis.from).toBe(20 * 60_000);
  });
});

describe('nextOccurrence', () => {
  it('skips quiet hours that ended before the start, and reads them on the local clock', () => {
    // 07:30 in a zone 5 h 30 min east of UTC is 02:00 UTC.
    const next = nextOccurrence(NIGHT, at(22, 2), 330);
    expect(next?.start).toBe(at(22, 16, 30));
    expect((next?.end ?? 0) - (next?.start ?? 0)).toBe(9 * HOUR);
  });
});

describe('hours of some days', () => {
  // 22 December 2026 is a Tuesday.
  const week = [{ ...NIGHT, days: [0, 1, 2, 3, 6] }, { start: '23:00', end: '09:00', days: [4, 5] }];

  it('wait for their day', () => {
    expect(nextOccurrence(week[1]!, at(22, 12), 0)).toMatchObject({ start: at(25, 23), end: at(26, 9) });
    expect(nextOccurrence(week[0]!, at(25, 12), 0)).toMatchObject({ start: at(27, 22) });
  });

  it('are on the clock only once the print or the night before reaches them', () => {
    const starts = (from: number, end: number) => nearOccurrences(week, from, [end], 0).map((one) => one?.start ?? null);
    expect(starts(at(22, 12), at(22, 14))).toEqual([at(22, 22), null]);
    expect(starts(at(24, 12), at(24, 14))).toEqual([at(24, 22), null]);
    expect(starts(at(25, 12), at(25, 14))).toEqual([null, at(25, 23)]);
    expect(starts(at(24, 12), at(26, 1))).toEqual([at(24, 22), at(25, 23)]);
    expect(fitAxis({ ...base, startAt: at(22, 12), ends: [at(22, 14)], windows: week })).toEqual({ from: at(22, 12), to: at(23, 7) });
  });

  it('begin on the same day after they are dragged', () => {
    expect(keepDay(at(23, 0, 30), at(22, 22), 15, 0)).toBe(at(22, 23, 45));
    expect(keepDay(at(21, 23), at(22, 22), 15, 0)).toBe(at(22, 0));
    expect(keepDay(at(22, 20), at(22, 22), 15, 0)).toBe(at(22, 20));
  });
});

describe('dragging', () => {
  it('turns a place on the axis into a time and back', () => {
    const axis = { from: at(22, 12), to: at(22, 22) };
    expect(timeAt(axis, 0.35)).toBe(at(22, 15, 30));
    expect(shareAt(axis, at(22, 15, 30))).toBeCloseTo(0.35);
  });

  it('snaps to whole steps of the wall clock, also in a zone with a quarter hour in it', () => {
    expect(snap(at(22, 12, 7), 15, 0)).toBe(at(22, 12));
    // 12:07 UTC is 17:52 in Nepal, which is nearest to 17:45: 12:00 UTC.
    expect(snap(at(22, 12, 7), 15, 345)).toBe(at(22, 12));
    // 12:07 UTC is 12:15 in a zone 8 minutes east.
    expect(snap(at(22, 12, 7), 15, 8)).toBe(at(22, 12, 7));
  });

  it('moves in minutes on a short axis and in quarters of an hour over a night', () => {
    expect(stepOf({ from: 0, to: 2 * HOUR })).toBe(1);
    expect(stepOf({ from: 0, to: 10 * HOUR })).toBe(5);
    expect(stepOf({ from: 0, to: 20 * HOUR })).toBe(15);
  });

  it('never lets one end of a window pass the other, or the window reach a full day', () => {
    const window = { start: at(22, 22), end: at(23, 7) };
    expect(moveEdge(window, 'start', at(23, 9), 15)).toEqual({ start: at(23, 6, 45), end: at(23, 7) });
    expect(moveEdge(window, 'start', at(21, 9), 15)).toEqual({ start: at(22, 7, 15), end: at(23, 7) });
    expect(moveEdge(window, 'end', at(22, 1), 15)).toEqual({ start: at(22, 22), end: at(22, 22, 15) });
    expect(moveEdge(window, 'end', at(23, 6), 15)).toEqual({ start: at(22, 22), end: at(23, 6) });
  });
});

describe('moveJoinedEdge', () => {
  const evening = { start: at(22, 19), end: at(22, 22) };
  const night = { start: at(22, 22), end: at(23, 7) };

  it('takes the hours next to it along, whichever side is dragged', () => {
    const moved = [{ ...evening, end: at(22, 21) }, { ...night, start: at(22, 21) }];
    expect(moveJoinedEdge([evening, night], 1, 'start', at(22, 21), 15)).toEqual(moved);
    expect(moveJoinedEdge([evening, night], 0, 'end', at(22, 21), 15)).toEqual(moved);
  });

  it('leaves hours alone that do not touch it, or that it would swallow', () => {
    const nap = { start: at(22, 13), end: at(22, 15) };
    expect(moveJoinedEdge([nap, null, night], 2, 'start', at(22, 21), 15)).toEqual([nap, null, { ...night, start: at(22, 21) }]);
    expect(moveJoinedEdge([evening, night], 1, 'start', at(22, 18), 15)).toEqual([evening, { ...night, start: at(22, 18) }]);
  });
});
