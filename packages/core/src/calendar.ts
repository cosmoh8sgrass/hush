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

/** One print: a call when it is predicted to be done. */
export function printCalendar({ name, startAt, finishAt, quiet }: PrintNight, hours: Hours, clock: Clock, now: number): string {
  const spans = quiet.map(({ start, end }) => `${clock(start)} to ${clock(end)}`).join(', ');
  const at = firstUp(finishAt, hours);
  return calendar([{ at, until: at + CALL, title: `3D print done: ${name}`, text: `Started at ${clock(startAt)}, ${spans ? `quiet from ${spans}, ` : ''}done at ${clock(finishAt)}, as Hush predicts it.` }], now);
}

/** Several prints in their order: a call for each change of the plate, before the start it is for, and one when the last is done. */
export function queueCalendar(queue: readonly QueuedPrint[], nameOf: (print: QueuedPrint) => string, options: Hours & Pick<QueueOptions, 'changeMinutes'>, clock: Clock, now: number): string {
  const change = options.changeMinutes * MINUTE;
  const visits = queue.map((print, i): Visit => {
    const [name, before] = [nameOf(print), queue[i - 1]];
    const text = `Start ${name} at ${clock(print.at)}. It is done at ${clock(print.finish)}, as Hush predicts it. Print ${i + 1} of ${queue.length}.`;
    return before
      ? { at: print.at - change, until: print.at, title: `Change the plate: ${nameOf(before)} off, ${name} on`, text }
      : { at: print.at, until: print.at + CALL, title: `Start the 3D print ${name}`, text };
  });
  const last = queue.at(-1);
  if (last) {
    const at = firstUp(last.finish, options);
    visits.push({ at, until: at + CALL, title: `3D print done: ${nameOf(last)}`, text: `The last of ${queue.length}, done at ${clock(last.finish)}, as Hush predicts it.` });
  }
  return calendar(visits, now);
}
