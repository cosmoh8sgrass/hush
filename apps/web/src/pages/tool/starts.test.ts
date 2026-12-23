import type { Preview } from '@u1-hush/core';
import { describe, expect, it } from 'vitest';
import { learn, previewOf, type KnownTimes } from './answer';
import { freeStarts, quietOver, startChoices } from './starts';

const at = (hour: number, minute = 0): number => Date.UTC(2026, 11, 22, hour, minute);
const HOURS = 3600;

/** Three hours as sliced in layers of five minutes, half as long again at Night. */
function known(): KnownTimes {
  const layers = (seconds: number): number[] => new Array<number>(36).fill(seconds);
  const timing = { protectSurface: true, limitAuxFan: true, limitCoverFan: true };
  const sliced = learn({}, { plate: 'p', sliced: { lead: 0, normal: layers(300), tail: 0, hardStarts: layers(9) } });
  return learn(sliced, { plate: 'p', level: 'night', ...timing, quiet: { quiet: layers(450), quietTail: 0, hardStarts: layers(0) } });
}
const planAt = (startAt: number): Preview | null =>
  previewOf(known(), 'p', { level: 'night', protectSurface: true, quietHours: [{ start: '22:00', end: '07:00' }], startAt, utcOffsetMinutes: 0, marginMinutes: 10 });

describe('the starts of the next day', () => {
  const choices = startChoices(planAt, at(12, 7), 0)!;
  const cost = (hour: number, minute = 0, day = 0): number => choices.find((choice) => choice.at === at(hour, minute) + day * 24 * HOURS * 1000)!.added;

  it('are every quarter of an hour from now on', () => {
    expect(choices).toHaveLength(96);
    expect([choices[0]!.at, choices[1]!.at, choices[95]!.at]).toEqual([at(12, 15), at(12, 30), at(12) + 24 * HOURS * 1000]);
  });

  it('cost what of the print falls in the quiet hours', () => {
    // Three hours from 18:45 end at 21:45, before the ten minutes of margin.
    expect(cost(18, 45)).toBe(0);
    expect(cost(19)).toBeGreaterThan(0);
    // All of it in the night.
    expect(cost(23)).toBe(1.5 * HOURS);
    expect(cost(7, 15, 1)).toBe(0);
  });

  it('that cost nothing are told as stretches', () => {
    expect(freeStarts(choices)).toEqual([
      { from: at(12, 15), to: at(18, 45) },
      { from: at(7, 15) + 24 * HOURS * 1000, to: at(12) + 24 * HOURS * 1000 },
    ]);
  });

  it('wait for the times', () => {
    expect(startChoices(() => null, at(12), 0)).toBeNull();
  });
});

describe('the end of the quiet hours a start falls into', () => {
  const night = { level: 'night', utcOffsetMinutes: 0, marginMinutes: 10, quietHours: [{ start: '19:00', end: '22:00', level: 'evening' as const }, { start: '22:00', end: '07:00' }] } as const;
  const over = (startAt: number): number | null => quietOver({ ...night, quietHours: [...night.quietHours], startAt });

  it('is the morning, with the margin, also from the hours before the night', () => {
    expect(over(at(23, 12))).toBe(at(24 + 7, 10));
    expect(over(at(20))).toBe(at(24 + 7, 10));
    expect(over(at(2))).toBe(at(7, 10));
  });

  it('counts a start whose routine would run into the quiet hours, and no other', () => {
    expect(over(at(18, 55))).toBe(at(24 + 7, 10));
    expect(over(at(18, 45))).toBeNull();
    expect(over(at(12))).toBeNull();
    expect(quietOver({ level: 'night', startAt: at(23) })).toBeNull();
  });
});
