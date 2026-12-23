/**
 * Quiet hours as text, for example `19:00-22:00=evening,22:00-07:00=silent sat+sun off`. The same
 * text is an option of the command, a part of a link to the web page and, on the printer, a setting
 * in `hush.cfg`. The macros read it with a reader of their own; both are held to
 * `firmware/test/night_hours.json`.
 */
import { QUIET_ORDER } from './levels.js';
import type { QuietLevelId, QuietWindow } from './types.js';

export interface Hours<Level = QuietLevelId | undefined> {
  /** "22:00" on the owner's clock. */
  start: string;
  /** Before `start` when it runs past midnight. "24:00" is the end of the day. */
  end: string;
  level: Level;
}

export interface DayHours<Level = QuietLevelId | undefined> {
  /** The days the spans start on, 0 for Monday. Null: every day that no other entry names. */
  days: readonly number[] | null;
  /** Empty: no quiet hours on these days. */
  spans: readonly Hours<Level>[];
}

export const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const FULL_NAMES = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const WEEK = [0, 1, 2, 3, 4, 5, 6];

const CLOCK = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/** Minutes after midnight, or null when the text is not a time of day. */
export function minuteOf(clock: string): number | null {
  const match = CLOCK.exec(clock.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function clockOf(minute: number): string {
  const m = ((minute % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** The end of a span in minutes after midnight, where "24:00" is a time too. */
export function endOf(clock: string): number | null {
  return clock.trim() === '24:00' ? 1440 : minuteOf(clock);
}

function spanOf<Level>(word: string, levels: readonly Level[], usual: Level): Hours<Level> {
  const [times = '', named, ...more] = word.split('=');
  const [start = '', end = '', ...rest] = times.split('-');
  const from = minuteOf(start);
  const to = endOf(end);
  if (more.length > 0 || rest.length > 0 || from === null || to === null) {
    throw new RangeError(`"${word}" is not a time span. Write it like 22:00-07:00 or 22:00-07:00=silent.`);
  }
  if (from === to) throw new RangeError(`"${word}" starts and ends at the same time. For the whole day write 00:00-24:00.`);
  const level = named === undefined ? usual : levels.find((known) => known === named);
  if (level === undefined && named !== undefined) throw new RangeError(`"${word}": there is no level "${named}". Use ${levels.join(', ')}.`);
  return { start: clockOf(from), end: to === 1440 ? '24:00' : clockOf(to), level: level as Level };
}

/** `fri`, `sat-sun`, `mon+wed+fri`. A range may run over the end of the week. */
function daysOf(word: string): number[] {
  const days = new Set<number>();
  for (const part of word.split('+')) {
    const ends = part.split('-').map((name) => (name.length < 3 ? -1 : FULL_NAMES.findIndex((full) => full.startsWith(name))));
    const [first = -1, last = first] = ends;
    if (ends.length > 2 || first < 0 || last < 0) {
      throw new RangeError(`"${word}" is not a time span and not a day. Days are ${DAY_NAMES.join(', ').toLowerCase()}, for example fri-sat 23:00-09:00 or sun off.`);
    }
    for (let day = first; ; day = (day + 1) % 7) {
      days.add(day);
      if (day === last) break;
    }
  }
  return [...days].sort((a, b) => a - b);
}

/** Read hours whose levels are any of `levels`, and `usual` where none is named. Throws a RangeError that says what is wrong in words for the owner. */
export function readDayHours<Level>(text: string, levels: readonly Level[], usual: Level): DayHours<Level>[] {
  const entries: { days: number[] | null; spans: Hours<Level>[]; off: boolean }[] = [];
  const open = (): boolean => {
    const last = entries.at(-1);
    return last !== undefined && last.days !== null && last.spans.length === 0 && !last.off;
  };
  for (const word of text.toLowerCase().split(/[\s,]+/).filter((w) => w !== '')) {
    if (word.includes(':')) {
      if (entries.length === 0) entries.push({ days: null, spans: [], off: false });
      entries.at(-1)?.spans.push(spanOf(word, levels, usual));
    } else if (word === 'off' && open()) {
      (entries.at(-1) as { off: boolean }).off = true;
    } else {
      const days = daysOf(word);
      if (open()) throw new RangeError(`Say which hours the days before "${word}" have, or off.`);
      entries.push({ days, spans: [], off: false });
    }
  }
  if (open()) throw new RangeError('The last days have no hours. Say which, or off.');
  const named = new Set(entries.flatMap((entry) => entry.days ?? []));
  const used = entries.filter((entry) => entry.days !== null || named.size < 7);
  if (!used.some((entry) => entry.spans.length > 0)) throw new RangeError('Give at least one time span, for example 22:00-07:00.');
  return used.map(({ days, spans }) => ({ days, spans }));
}

/** Days that follow each other, as [first, last]. A run may go over the end of the week. */
export function runsOf(days: readonly number[]): [number, number][] {
  if (days.length === 7) return [[0, 6]];
  const on = new Set(days);
  return days
    .filter((day) => !on.has((day + 6) % 7))
    .map((first) => {
      let last = first;
      while (on.has((last + 1) % 7)) last = (last + 1) % 7;
      return [first, last];
    });
}

const shortDay = (day: number): string => (DAY_NAMES[day] as string).toLowerCase();

/** `fri-sat`, `mon+wed`: days as `readDayHours` takes them. */
export function daysText(days: readonly number[]): string {
  return runsOf(days)
    .map(([first, last]) => (first === last ? shortDay(first) : `${shortDay(first)}-${shortDay(last)}`))
    .join('+');
}

/** The hours as text. Reading it again gives the same hours. */
export function writeDayHours(entries: readonly DayHours<string | undefined>[]): string {
  return entries
    .filter((entry) => entry.days !== null || entry.spans.length > 0)
    .map(({ days, spans }) => {
      const hours = spans.map((span) => `${span.start}-${span.end}${span.level === undefined ? '' : `=${span.level}`}`).join(',') || 'off';
      return days === null ? hours : `${daysText(days)} ${hours}`;
    })
    .join(' ');
}

/** The days an entry stands for. An entry without days has those that no other entry names. */
export function daysIn(entries: readonly Pick<DayHours<unknown>, 'days'>[], entry: Pick<DayHours<unknown>, 'days'>): readonly number[] {
  if (entry.days !== null) return entry.days;
  const named = new Set(entries.flatMap((other) => other.days ?? []));
  return WEEK.filter((day) => !named.has(day));
}

/** "Mon to Thu", "Sat and Sun", "every day". */
export function dayWords(days: readonly number[]): string {
  if (days.length === 7) return 'every day';
  const names = runsOf(days).flatMap(([first, last]) => {
    const [from, to] = [DAY_NAMES[first] as string, DAY_NAMES[last] as string];
    if (first === last) return [from];
    return (first + 1) % 7 === last ? [from, to] : [`${from} to ${to}`];
  });
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** The windows the engine takes for hours that may differ by day. */
export function windowsOf(entries: readonly DayHours[]): QuietWindow[] {
  return entries.flatMap((entry) => {
    const days = daysIn(entries, entry);
    if (days.length === 0) return [];
    return entry.spans.map(({ start, end, level }) => ({ start, end, ...(level === undefined ? {} : { level }), ...(days.length === 7 ? {} : { days }) }));
  });
}

/** Read quiet hours for a print: a built-in level or none after each span. Throws a RangeError in words for the owner. */
export function readQuietHours(text: string): DayHours[] {
  return readDayHours<QuietLevelId | undefined>(text, [...QUIET_ORDER].reverse(), undefined);
}
