import { formatClock } from './format';

export interface PrintNight {
  /** Name of the print, without the file's extension. */
  name: string;
  startAt: number;
  finishAt: number;
  /** When it is quiet, in epoch milliseconds. */
  quiet: ReadonlyArray<{ start: number; end: number }>;
  utcOffsetMinutes: number;
}

const stamp = (at: number): string => new Date(at).toISOString().replace(/[-:]|\.\d{3}/g, '');
const escaped = (text: string): string => text.replace(/[\\;,]/g, '\\$&').replace(/\n/g, '\\n');

/** Lines of at most 75 bytes, as RFC 5545 has them. */
function folded(line: string): string {
  const encoder = new TextEncoder();
  let out = '';
  let used = 0;
  for (const character of line) {
    const bytes = encoder.encode(character).length;
    if (used + bytes > 75) {
      out += '\r\n ';
      used = 1;
    }
    out += character;
    used += bytes;
  }
  return out;
}

/** The print as a calendar entry that calls when it is predicted to be done. */
export function calendarEntry({ name, startAt, finishAt, quiet, utcOffsetMinutes: offset }: PrintNight, now: number): string {
  const spans = quiet.map(({ start, end }) => `${formatClock(start, offset)} to ${formatClock(end, offset)}`).join(', ');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Hush//Night mode for the Snapmaker U1//EN',
    'BEGIN:VEVENT',
    `UID:${startAt}-${finishAt}@hush`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART:${stamp(startAt)}`,
    `DTEND:${stamp(finishAt)}`,
    `SUMMARY:${escaped(`3D print: ${name}`)}`,
    `DESCRIPTION:${escaped(`${spans ? `Quiet from ${spans}. ` : ''}Done at ${formatClock(finishAt, offset)}, as Hush predicts it.`)}`,
    // It does not make anyone busy.
    'TRANSP:TRANSPARENT',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escaped(`${name} should be done`)}`,
    'TRIGGER;RELATED=END:PT0M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.map(folded).join('\r\n')}\r\n`;
}
