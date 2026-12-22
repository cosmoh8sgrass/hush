import type { QuietWindow } from '@u1-hush/core';
import { UsageError } from './errors.js';
import { parseLevel } from './limits.js';

const CLOCK = /^(\d{1,2}):(\d{2})$/;
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

function two(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** Minutes after midnight for "HH:MM", or null. "24:00" is allowed only where `endOfDay` says so. */
function clockMinutes(text: string, endOfDay: boolean): number | null {
  const m = CLOCK.exec(text.trim());
  if (!m) return null;
  const hours = Number(m[1]);
  const minutes = Number(m[2]);
  if (minutes > 59 || hours > 24 || (hours === 24 && (minutes !== 0 || !endOfDay))) return null;
  return hours * 60 + minutes;
}

/** `45`, `45m`, `1h30`, `1h30m`, `2h`: a length of time, in seconds. A bare number is minutes. */
export function parseLength(text: string, option: string): number {
  const m = /^\s*(?:(\d+)\s*h\s*)?(?:(\d+)\s*(?:m|min)?)?\s*$/i.exec(text);
  if (!m || (m[1] === undefined && m[2] === undefined)) throw new UsageError(`${option} "${text}" is not a length of time. Write it like 45m or 1h30m.`);
  return (Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)) * 60;
}

/**
 * `22:00-07:00` or several separated by commas, each with a level of its own when it says so
 * (`20:00-22:00=evening`). A window whose end is before its start runs past midnight.
 * `option` is what the owner typed the hours after, for the messages.
 */
export function parseQuietHours(text: string, option = '--quiet-hours'): QuietWindow[] {
  const example = 'Write it like 22:00-07:00, or 22:00-07:00,13:00-14:00 for two windows.';
  const windows: QuietWindow[] = [];
  for (const part of text.split(',')) {
    const [hours, level, ...more] = part.trim().split('=') as [string, ...string[]];
    const sides = more.length > 0 ? [] : hours.split('-');
    const start = sides.length === 2 ? clockMinutes(sides[0] as string, false) : null;
    const end = sides.length === 2 ? clockMinutes(sides[1] as string, true) : null;
    if (start === null || end === null) {
      throw new UsageError(`${option} "${part.trim()}" is not a time window. ${example}`);
    }
    if (start === end % 1440) {
      throw new UsageError(
        `${option} "${part.trim()}" starts and ends at the same time.${option === '--quiet-hours' ? ' To quiet the whole print, leave --quiet-hours out.' : ''}`,
      );
    }
    const text24 = (minutes: number): string => `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
    windows.push({ start: text24(start), end: text24(end), ...(level === undefined ? {} : { level: parseLevel(level.trim(), option) }) });
  }
  return windows;
}

/**
 * A point in time from the command line.
 *
 * `HH:MM` is the next time the computer's clock shows it, counted from `from`: today if that
 * is still ahead, otherwise tomorrow. A date and time (`2026-12-22T07:00`) is read on the
 * computer's clock unless it ends in a zone (`Z`, `+05:30`).
 */
export function parseWhen(text: string, from: number, option: string): number {
  const trimmed = text.trim();
  const minutes = clockMinutes(trimmed, false);
  if (minutes !== null) {
    const at = new Date(from);
    at.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
    if (at.getTime() < from) at.setDate(at.getDate() + 1);
    return at.getTime();
  }

  const m = DATE_TIME.exec(trimmed);
  if (m) {
    const [year, month, day, hour, minute] = [m[1], m[2], m[3], m[4], m[5]].map(Number) as [number, number, number, number, number];
    const second = m[6] === undefined ? 0 : Number(m[6]);
    const zone = m[7];
    // Built as UTC first so an impossible date (month 13, 30 February) is caught by reading it back.
    const utc = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
    const real =
      utc.getUTCFullYear() === year &&
      utc.getUTCMonth() === month - 1 &&
      utc.getUTCDate() === day &&
      utc.getUTCHours() === hour &&
      utc.getUTCMinutes() === minute &&
      utc.getUTCSeconds() === second;
    if (real) {
      if (zone === undefined) return new Date(year, month - 1, day, hour, minute, second).getTime();
      if (zone === 'Z') return utc.getTime();
      const sign = zone.startsWith('-') ? -1 : 1;
      const digits = zone.slice(1).replace(':', '');
      const offset = sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2)));
      return utc.getTime() - offset * 60_000;
    }
  }
  throw new UsageError(
    `${option} "${text}" is not a time. Use HH:MM (for example 22:30) or a date and time like 2026-12-22T07:00.`,
  );
}
