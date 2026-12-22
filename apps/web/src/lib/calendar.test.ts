import { describe, expect, it } from 'vitest';
import { calendarEntry } from './calendar';

const at = (day: number, hour: number, minute = 0): number => Date.UTC(2026, 11, day, hour, minute);
const entry = calendarEntry(
  { name: 'Drache; groß, für Weihnachten und noch viel länger als eine Zeile sein darf', startAt: at(22, 20, 58), finishAt: at(23, 6, 30), quiet: [{ start: at(22, 21, 49), end: at(23, 6, 30) }], utcOffsetMinutes: 60 },
  at(22, 20, 57),
);

describe('calendarEntry', () => {
  it('has lines a calendar takes: ended by CRLF, 75 bytes at most', () => {
    const lines = entry.split('\r\n');
    expect(lines.pop()).toBe('');
    expect(entry.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    for (const line of lines) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });

  it('says when, in UTC, and calls at the end', () => {
    const text = entry.replace(/\r\n /g, '');
    expect(text).toContain('DTSTART:20261222T205800Z\r\nDTEND:20261223T063000Z\r\n');
    expect(text).toContain('SUMMARY:3D print: Drache\\; groß\\, für Weihnachten und noch viel länger als eine Zeile sein darf\r\n');
    expect(text).toContain('DESCRIPTION:Quiet from 22:49 to 07:30. Done at 07:30\\, as Hush predicts it.\r\n');
    expect(text).toContain('TRIGGER;RELATED=END:PT0M\r\n');
  });
});
