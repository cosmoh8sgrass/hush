import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { levelAt, parseSchedule, secondsIn } from '../src/index.js';

const HOUR = 3600;
const at = (text: string): number => new Date(text).getTime();

describe('how much of a print is in quiet hours', () => {
  const zone = process.env['TZ'];
  beforeAll(() => void (process.env['TZ'] = 'Europe/Berlin'));
  afterAll(() => void (zone === undefined ? delete process.env['TZ'] : (process.env['TZ'] = zone)));

  it('counts to the second, over midnight and over several nights', () => {
    const night = parseSchedule('22:00-07:00');
    expect(secondsIn(night, at('2026-12-21T20:00:30'), at('2026-12-21T22:00:45'))).toBe(45);
    expect(secondsIn(night, at('2026-12-21T21:00'), at('2026-12-22T06:30'))).toBe(8.5 * HOUR);
    expect(secondsIn(night, at('2026-12-21T12:00'), at('2026-12-23T12:00'))).toBe(18 * HOUR);
    expect(secondsIn(night, at('2026-12-21T07:00'), at('2026-12-21T22:00'))).toBe(0);
  });

  it('takes the night in which the clocks go back as it was: one hour longer', () => {
    const night = parseSchedule('22:00-07:00');
    expect(secondsIn(night, at('2026-10-24T20:00'), at('2026-10-25T12:00'))).toBe(10 * HOUR);
    expect(secondsIn(night, at('2026-03-28T20:00'), at('2026-03-29T12:00'))).toBe(8 * HOUR);
  });

  it('a night belongs to the day it starts on', () => {
    // Friday 25 December 2026. Its night goes on into Saturday, with Friday's hours.
    const hours = parseSchedule('22:00-07:00 fri-sat 23:30-09:00=silent');
    expect(levelAt(hours, new Date('2026-12-25T06:59'))).toBe('night');
    expect(levelAt(hours, new Date('2026-12-25T22:30'))).toBeNull();
    expect(levelAt(hours, new Date('2026-12-26T08:59'))).toBe('silent');
    expect(levelAt(hours, new Date('2026-12-27T08:59'))).toBe('silent');
    expect(levelAt(hours, new Date('2026-12-28T06:59'))).toBe('night');
    expect(levelAt(hours, new Date('2026-12-28T08:59'))).toBeNull();
    expect(levelAt(parseSchedule('00:00-24:00'), new Date('2026-12-28T23:59'))).toBe('night');
  });
});
