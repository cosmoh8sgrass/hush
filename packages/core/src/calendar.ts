/**
 * Prints for the calendar: an entry for each time somebody is needed at the printer, with an alarm
 * at its start. An alarm at the end of an entry as long as the print would do in theory, but not
 * every calendar rings then. What is done in the quiet hours is told when they are over.
 * iCalendar (RFC 5545), which every calendar opens.
 */
import { firstUp } from './queue.js';
import type { QueuedPrint, QueueOptions } from './queue.js';

interface Visit {
  /** When somebody is needed, and until when, in epoch milliseconds. */
  at: number;
  until: number;
  title: string;
  text: string;
}

type Hours = Pick<QueueOptions, 'quietHours' | 'utcOffsetMinutes'>;
/** Writes a time as its reader does. */
type Clock = (at: number) => string;

const MINUTE = 60_000;
/** An entry that is only a call: long enough to be seen in a day of the calendar. */
const CALL = 15 * MINUTE;

const stamp = (at: number): string => new Date(at).toISOString().replace(/[-:]|\.\d{3}/g, '');
const escaped = (text: string): string => text.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');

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

function calendar(visits: readonly Visit[], now: number): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Hush//Night mode for the Snapmaker U1//EN',
    ...visits.flatMap(({ at, until, title, text }, i) => [
      'BEGIN:VEVENT',
      `UID:${now}-${at}-${i}@hush`,
      `DTSTAMP:${stamp(now)}`,
      `DTSTART:${stamp(at)}`,
      `DTEND:${stamp(until)}`,
      `SUMMARY:${escaped(title)}`,
      `DESCRIPTION:${escaped(text)}`,
      // It does not make anyone busy.
      'TRANSP:TRANSPARENT',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escaped(title)}`,
      'TRIGGER:PT0M',
      'END:VALARM',
      'END:VEVENT',
    ]),
    'END:VCALENDAR',
  ];
  return `${lines.map(folded).join('\r\n')}\r\n`;
}

export interface PrintNight {
  /** Name of the print, without the file's extension. */
  name: string;
  startAt: number;
  finishAt: number;
  /** When it is quiet, in epoch milliseconds. */
  quiet: ReadonlyArray<{ start: number; end: number }>;
}

/** What the entries say. Times come as the reader writes them. */
export interface CalendarWords {
  done: (name: string) => string;
  start: (name: string) => string;
  change: (off: string, on: string) => string;
  /** `quiet`: from and to, for each quiet stretch. */
  printed: (print: { start: string; finish: string; quiet: ReadonlyArray<[string, string]> }) => string;
  next: (print: { name: string; start: string; finish: string; number: number; of: number }) => string;
  last: (print: { finish: string; of: number }) => string;
}

export const CALENDAR_ENGLISH: CalendarWords = {
  done: (name) => `3D print done: ${name}`,
  start: (name) => `Start the 3D print ${name}`,
  change: (off, on) => `Change the plate: ${off} off, ${on} on`,
  printed: ({ start, finish, quiet }) => `Started at ${start}, ${quiet.length > 0 ? `quiet from ${quiet.map(([from, to]) => `${from} to ${to}`).join(', ')}, ` : ''}done at ${finish}, as Hush predicts it.`,
  next: ({ name, start, finish, number, of }) => `Start ${name} at ${start}. It is done at ${finish}, as Hush predicts it. Print ${number} of ${of}.`,
  last: ({ finish, of }) => `The last of ${of}, done at ${finish}, as Hush predicts it.`,
};

/** One print: a call when it is predicted to be done. */
export function printCalendar({ name, startAt, finishAt, quiet }: PrintNight, hours: Hours, clock: Clock, now: number, words = CALENDAR_ENGLISH): string {
  const at = firstUp(finishAt, hours);
  const text = words.printed({ start: clock(startAt), finish: clock(finishAt), quiet: quiet.map(({ start, end }) => [clock(start), clock(end)]) });
  return calendar([{ at, until: at + CALL, title: words.done(name), text }], now);
}

/** Several prints in their order: a call for each change of the plate, before the start it is for, and one when the last is done. */
export function queueCalendar(
  queue: readonly QueuedPrint[],
  nameOf: (print: QueuedPrint) => string,
  options: Hours & Pick<QueueOptions, 'changeMinutes'>,
  clock: Clock,
  now: number,
  words = CALENDAR_ENGLISH,
): string {
  const change = options.changeMinutes * MINUTE;
  const visits = queue.map((print, i): Visit => {
    const [name, before] = [nameOf(print), queue[i - 1]];
    const text = words.next({ name, start: clock(print.at), finish: clock(print.finish), number: i + 1, of: queue.length });
    return before
      ? { at: print.at - change, until: print.at, title: words.change(nameOf(before), name), text }
      : { at: print.at, until: print.at + CALL, title: words.start(name), text };
  });
  const last = queue.at(-1);
  if (last) {
    const at = firstUp(last.finish, options);
    visits.push({ at, until: at + CALL, title: words.done(nameOf(last)), text: words.last({ finish: clock(last.finish), of: queue.length }) });
  }
  return calendar(visits, now);
}
