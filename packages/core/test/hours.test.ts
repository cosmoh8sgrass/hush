import { describe, expect, it } from 'vitest';
import { readQuietHours, windowsOf, writeDayHours } from '../src/hours.js';

const windows = (text: string) => windowsOf(readQuietHours(text));

describe('quiet hours as text', () => {
  it('gives every day the same hours unless days are named', () => {
    expect(windows('20:00-22:00=evening,22:00-7:00')).toEqual([
      { start: '20:00', end: '22:00', level: 'evening' },
      { start: '22:00', end: '07:00' },
    ]);
  });

  it('gives named days their own hours and the rest of the week the others', () => {
    expect(windows('22:00-07:00=night fri-sat 23:00-09:00=silent')).toEqual([
      { start: '22:00', end: '07:00', level: 'night', days: [0, 1, 2, 3, 6] },
      { start: '23:00', end: '09:00', level: 'silent', days: [4, 5] },
    ]);
    expect(windows('22:00-07:00 sat+sun off')).toEqual([{ start: '22:00', end: '07:00', days: [0, 1, 2, 3, 4] }]);
    expect(windows('mon 09:00-17:00')).toEqual([{ start: '09:00', end: '17:00', days: [0] }]);
  });

  it('writes text that reads back as the same hours', () => {
    for (const text of ['22:00-07:00', '20:00-22:00=evening,22:00-24:00', '22:00-07:00=night sun-thu 21:00-06:30=silent', 'mon+wed 09:00-17:00', '22:00-07:00 sat-sun off']) {
      expect(writeDayHours(readQuietHours(text))).toBe(text);
    }
  });

  it('says what is wrong in words', () => {
    expect(() => readQuietHours('22:00-07:00=own')).toThrow('there is no level "own". Use evening, night, silent.');
    expect(() => readQuietHours('22:00-07:00 fri')).toThrow('The last days have no hours');
    expect(() => readQuietHours('')).toThrow('Give at least one time span');
  });
});
