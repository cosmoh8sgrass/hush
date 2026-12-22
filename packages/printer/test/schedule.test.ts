import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { formatSchedule, parseSchedule, scheduleWords } from '../src/schedule.js';

/** The macros on the printer are held to the same table: tests H5 and H10 in firmware/test/run_tests.py. */
const TABLE = JSON.parse(readFileSync(new URL('../../../firmware/test/night_hours.json', import.meta.url), 'utf8')) as {
  good: { typed: string; hours: string; words: string }[];
  bad: string[];
};

describe('night hours as text', () => {
  it.each(TABLE.good)('reads $typed as the printer does', ({ typed, hours, words }) => {
    const schedule = parseSchedule(typed);
    expect(formatSchedule(schedule)).toBe(hours);
    expect(scheduleWords(schedule)).toBe(words);
    expect(parseSchedule(hours)).toEqual(schedule);
  });

  it.each(TABLE.bad)('refuses "%s" as the printer does', (text) => {
    expect(() => parseSchedule(text)).toThrow(RangeError);
  });

  it('gives spans without a level the one asked for', () => {
    expect(formatSchedule(parseSchedule('20:00-22:00=evening 22:00-07:00', 'silent'))).toBe('20:00-22:00=evening,22:00-07:00=silent');
  });
});
