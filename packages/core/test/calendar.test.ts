import { describe, expect, it } from 'vitest';
import { printCalendar, queueCalendar, type QueuedPrint } from '../src/index.js';

const at = (day: number, hour: number, minute = 0): number => Date.UTC(2026, 11, day, hour, minute);
/** An hour ahead of UTC, as somebody in Berlin reads it. */
const HOURS = { quietHours: [{ start: '22:00', end: '07:00' }], utcOffsetMinutes: 60 };
const clock = (time: number): string => new Date(time + 3_600_000).toISOString().slice(11, 16);
/** What a calendar makes of the lines: the entries, each with its start, end, title and text. */
const entries = (file: string): string[][] =>
  file
    .replace(/\r\n /g, '')
    .split('BEGIN:VEVENT')
    .slice(1)
    .map((entry) => ['DTSTART', 'DTEND', 'SUMMARY', 'DESCRIPTION'].map((name) => new RegExp(`^${name}:(.*)\r$`, 'm').exec(entry)?.[1] as string));

describe('one print in the calendar', () => {
  const night = { name: 'Drache; groß, für Weihnachten und noch viel länger als eine Zeile sein darf', startAt: at(22, 20, 58), finishAt: at(23, 3, 30), quiet: [{ start: at(22, 21, 0), end: at(23, 3, 30) }] };
  const file = printCalendar(night, HOURS, clock, at(22, 20, 57));

  it('has lines a calendar takes: ended by CRLF, 75 bytes at most', () => {
    const lines = file.split('\r\n');
    expect(lines.pop()).toBe('');
    expect(file.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    for (const line of lines) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });

  it('wakes nobody: what is done at half past four is told at seven', () => {
    expect(entries(file)).toEqual([
      ['20261223T060000Z', '20261223T061500Z', '3D print done: Drache\\; groß\\, für Weihnachten und noch viel länger als eine Zeile sein darf', 'Started at 21:58\\, quiet from 22:00 to 04:30\\, done at 04:30\\, as Hush predicts it.'],
    ]);
  });

  it('calls at once for a print that is done in the day', () => {
    const [entry] = entries(printCalendar({ name: 'box', startAt: at(22, 10), finishAt: at(22, 12), quiet: [] }, HOURS, clock, at(22, 9)));
    expect(entry).toEqual(['20261222T120000Z', '20261222T121500Z', '3D print done: box', 'Started at 11:00\\, done at 13:00\\, as Hush predicts it.']);
  });
});

describe('several prints in the calendar', () => {
  const print = (index: number, start: number, finish: number): QueuedPrint => ({ index, at: start, ready: start, finish, seconds: (finish - start) / 1000, added: 0, quietSeconds: 0, loudStart: false, nightPauses: [], nightToolChanges: 0, loosened: false, late: false });
  const names = ['short', 'long'];
  const queue = [print(1, at(22, 20), at(23, 3)), print(0, at(23, 6, 20), at(23, 7))];
  const file = queueCalendar(queue, ({ index }) => names[index] as string, { ...HOURS, changeMinutes: 20 }, clock, at(22, 19));

  it('calls for each plate and at the end, and not at four in the night', () => {
    expect(entries(file)).toEqual([
      ['20261222T200000Z', '20261222T201500Z', 'Start the 3D print long', 'Start long at 21:00. It is done at 04:00\\, as Hush predicts it. Print 1 of 2.'],
      ['20261223T060000Z', '20261223T062000Z', 'Change the plate: long off\\, short on', 'Start short at 07:20. It is done at 08:00\\, as Hush predicts it. Print 2 of 2.'],
      ['20261223T070000Z', '20261223T071500Z', '3D print done: short', 'The last of 2\\, done at 08:00\\, as Hush predicts it.'],
    ]);
    expect(file.match(/TRIGGER:PT0M/g)).toHaveLength(3);
    expect(new Set(file.match(/UID:\S+/g)).size).toBe(3);
  });
});
