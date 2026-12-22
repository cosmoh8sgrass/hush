/**
 * Night hours as text, for example `19:00-22:00=evening,22:00-07:00=silent sat+sun off`. The same
 * text is a setting in `hush.cfg`, what `HUSH_NIGHT HOURS=` takes on the printer, and what an owner
 * types after `hush night`. The macros read it with a reader of their own; both are held to
 * `firmware/test/night_hours.json`.
 */

import { BUILT_IN_LEVELS, type BuiltInLevel } from './own.js';

/** `own` is the owner's own limits. The printer takes it once there are any: see own.ts. */
export type NightLevel = BuiltInLevel | 'own';
export const NIGHT_LEVELS: readonly NightLevel[] = [...BUILT_IN_LEVELS, 'own'];

export const usesOwn = (schedule: NightSchedule): boolean => schedule.some((entry) => entry.spans.some((span) => span.level === 'own'));

export interface NightSpan {
  /** "22:00" on the printer owner's clock. */
  start: string;
  /** Before `start` when it runs past midnight. "24:00" is the end of the day. */
  end: string;
  level: NightLevel;
}

export interface NightDays {
  /** The days the spans start on, 0 for Monday. Null: every day that no other entry names. */
  days: readonly number[] | null;
  /** Empty: no night hours on these days. */
  spans: readonly NightSpan[];
}

/** The entry for the days that no other names comes first, and there is at most one. */
export type NightSchedule = readonly NightDays[];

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

/** Says what is wrong with a pair of times, or null when they are night hours. */
export function spanProblem(start: string, end: string): string | null {
  const from = minuteOf(start);
  const to = endOf(end);
  if (from === null || to === null) return 'Give both times as HH:MM, for example 22:00 and 07:00.';
  if (from === to) return 'Night hours cannot start and end at the same time. For the whole day use 00:00 and 24:00.';
  return null;
}

function spanOf(word: string, usual: NightLevel): NightSpan {
  const [times = '', named, ...more] = word.split('=');
  const [start = '', end = '', ...rest] = times.split('-');
  const from = minuteOf(start);
  const to = endOf(end);
  if (more.length > 0 || rest.length > 0 || from === null || to === null) {
    throw new RangeError(`"${word}" is not a time span. Write it like 22:00-07:00 or 22:00-07:00=silent.`);
  }
  if (from === to) throw new RangeError(`"${word}" starts and ends at the same time. For the whole day write 00:00-24:00.`);
  const level = named === undefined ? usual : NIGHT_LEVELS.find((known) => known === named);
  if (level === undefined) throw new RangeError(`"${word}": there is no level "${named}". Use ${NIGHT_LEVELS.join(', ')}.`);
  return { start: clockOf(from), end: to === 1440 ? '24:00' : clockOf(to), level };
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

/** Read night hours. Throws a RangeError that says what is wrong in words for the owner. */
export function parseSchedule(text: string, usual: NightLevel = 'night'): NightSchedule {
  const entries: { days: number[] | null; spans: NightSpan[]; off: boolean }[] = [];
  const open = (): boolean => {
    const last = entries.at(-1);
    return last !== undefined && last.days !== null && last.spans.length === 0 && !last.off;
  };
  for (const word of text.toLowerCase().split(/[\s,]+/).filter((w) => w !== '')) {
    if (word.includes(':')) {
      if (entries.length === 0) entries.push({ days: null, spans: [], off: false });
      entries.at(-1)?.spans.push(spanOf(word, usual));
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
function runsOf(days: readonly number[]): [number, number][] {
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

/** Without an entry that says there are no hours on the days that nothing is said about. */
const withHours = (schedule: NightSchedule): NightSchedule => schedule.filter((entry) => entry.days !== null || entry.spans.length > 0);

/** The text `hush.cfg` keeps. Reading it again gives the same schedule. */
export function formatSchedule(schedule: NightSchedule): string {
  return withHours(schedule)
    .map(({ days, spans }) => {
      const names = runsOf(days ?? []).map(([first, last]) => (first === last ? shortDay(first) : `${shortDay(first)}-${shortDay(last)}`));
      const hours = spans.map((span) => `${span.start}-${span.end}=${span.level}`).join(',') || 'off';
      return days === null ? hours : `${names.join('+')} ${hours}`;
    })
    .join(' ');
}

/** The days an entry stands for. An entry without days has those that no other entry names. */
export function daysIn(schedule: NightSchedule, entry: NightDays): readonly number[] {
  if (entry.days !== null) return entry.days;
  const named = new Set(schedule.flatMap((other) => other.days ?? []));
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

/** The hours in plain words, as the macros say them. */
export function scheduleWords(schedule: NightSchedule): string {
  return withHours(schedule)
    .map((entry) => `${dayWords(daysIn(schedule, entry))} ${entry.spans.map((s) => `${s.start} to ${s.end} ${s.level}`).join(', ') || 'none'}`)
    .join('. ');
}

/** Says what an owner still has to give before these are night hours, or null. */
export function scheduleProblem(schedule: NightSchedule): string | null {
  for (const { days, spans } of schedule) {
    if (days?.length === 0) return 'Pick at least one day, or remove those days again.';
    for (const { start, end } of spans) {
      const problem = spanProblem(start, end);
      if (problem !== null) return problem;
    }
  }
  return schedule.some((entry) => entry.spans.length > 0) ? null : 'Give at least one time span, for example 22:00 to 07:00.';
}
