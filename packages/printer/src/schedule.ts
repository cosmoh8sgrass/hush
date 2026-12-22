/**
 * Night hours of the printer: quiet hours with a level for every span, `own` among them. The text
 * form is the one of the command and the web page, see hours.ts of the core.
 */

import { dayWords, daysIn, endOf, minuteOf, readDayHours, writeDayHours, type DayHours, type Hours } from '@u1-hush/core';
import { BUILT_IN_LEVELS, type BuiltInLevel } from './own.js';

export { DAY_NAMES, clockOf, dayWords, daysIn, endOf, minuteOf } from '@u1-hush/core';

/** `own` is the owner's own limits. The printer takes it once there are any: see own.ts. */
export type NightLevel = BuiltInLevel | 'own';
export const NIGHT_LEVELS: readonly NightLevel[] = [...BUILT_IN_LEVELS, 'own'];

export type NightSpan = Hours<NightLevel>;
export type NightDays = DayHours<NightLevel>;

/** The entry for the days that no other names comes first, and there is at most one. */
export type NightSchedule = readonly NightDays[];

export const usesOwn = (schedule: NightSchedule): boolean => schedule.some((entry) => entry.spans.some((span) => span.level === 'own'));

/** Says what is wrong with a pair of times, or null when they are night hours. */
export function spanProblem(start: string, end: string): string | null {
  const from = minuteOf(start);
  const to = endOf(end);
  if (from === null || to === null) return 'Give both times as HH:MM, for example 22:00 and 07:00.';
  if (from === to) return 'Night hours cannot start and end at the same time. For the whole day use 00:00 and 24:00.';
  return null;
}

/** Read night hours. Throws a RangeError that says what is wrong in words for the owner. */
export function parseSchedule(text: string, usual: NightLevel = 'night'): NightSchedule {
  return readDayHours<NightLevel>(text, NIGHT_LEVELS, usual);
}

/** The text `hush.cfg` keeps. Reading it again gives the same schedule. */
export const formatSchedule = (schedule: NightSchedule): string => writeDayHours(schedule);

/** The hours in plain words, as the macros say them. */
export function scheduleWords(schedule: NightSchedule): string {
  return schedule
    .filter((entry) => entry.days !== null || entry.spans.length > 0)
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
