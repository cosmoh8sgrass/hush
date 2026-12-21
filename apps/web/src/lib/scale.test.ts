import { describe, expect, it } from 'vitest';
import { formatClock } from './format';
import { clockTicks, niceTicks, timeUnitFor } from './scale';

describe('niceTicks', () => {
  it('starts at zero and covers the maximum with round steps', () => {
    expect(niceTicks(37)).toEqual([0, 10, 20, 30, 40]);
    expect(niceTicks(4.2)).toEqual([0, 2, 4, 6]);
    expect(niceTicks(0.9)).toEqual([0, 0.5, 1]);
    expect(niceTicks(14, 3)).toEqual([0, 5, 10, 15]);
  });

  it('does not add a step when the maximum is already on a tick', () => {
    expect(niceTicks(40)).toEqual([0, 10, 20, 30, 40]);
  });

  it('copes with an empty chart', () => {
    expect(niceTicks(0)).toEqual([0, 1]);
  });
});

describe('timeUnitFor', () => {
  it('picks the unit that keeps numbers small', () => {
    expect(timeUnitFor(90).short).toBe('s');
    expect(timeUnitFor(45 * 60).short).toBe('min');
    expect(timeUnitFor(3 * 3600).short).toBe('h');
  });
});

describe('clockTicks', () => {
  const IST = 330;
  // 22:15 IST on 21 Dec to 07:48 IST on 22 Dec
  const from = Date.UTC(2026, 11, 21, 16, 45);
  const to = Date.UTC(2026, 11, 22, 2, 18);

  it('lands on round local times inside the range', () => {
    const ticks = clockTicks(from, to, IST, 6);
    expect(ticks.map((t) => formatClock(t.at, IST))).toEqual(['00:00', '02:00', '04:00', '06:00']);
    expect(ticks.every((t) => t.at >= from && t.at <= to)).toBe(true);
  });

  it('flags local midnight', () => {
    const ticks = clockTicks(from, to, IST, 12);
    expect(ticks.filter((t) => t.midnight).map((t) => formatClock(t.at, IST))).toEqual(['00:00']);
    expect(ticks[0] && formatClock(ticks[0].at, IST)).toBe('23:00');
  });

  it('never returns more ticks than asked for', () => {
    for (const max of [2, 3, 5, 8, 20]) {
      expect(clockTicks(from, to, IST, max).length).toBeLessThanOrEqual(max);
    }
  });

  it('uses whole days for a range of several days', () => {
    const ticks = clockTicks(from, from + 9 * 86_400_000, IST, 4);
    expect(ticks.length).toBeLessThanOrEqual(4);
    expect(ticks.every((t) => t.midnight)).toBe(true);
  });

  it('returns nothing for an empty range', () => {
    expect(clockTicks(to, from, IST, 6)).toEqual([]);
  });
});
