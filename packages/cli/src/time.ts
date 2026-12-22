import { minuteOf, readQuietHours, windowsOf } from '@u1-hush/core';
import type { QuietWindow } from '@u1-hush/core';
import { UsageError } from './errors.js';

const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

/** `45`, `45m`, `1h30`, `1h30m`, `2h`: a length of time, in seconds. A bare number is minutes. */
export function parseLength(text: string, option: string): number {
  const m = /^\s*(?:(\d+)\s*h\s*)?(?:(\d+)\s*(?:m|min)?)?\s*$/i.exec(text);
  if (!m || (m[1] === undefined && m[2] === undefined)) throw new UsageError(`${option} "${text}" is not a length of time. Write it like 45m or 1h30m.`);
  return (Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)) * 60;
}

/**
 * `22:00-07:00`, or several with a level each and other hours on some days
 * (`20:00-22:00=evening,22:00-07:00 fri-sat 23:00-09:00`).
 * `option` is what the owner typed the hours after, for the messages.
 */
export function parseQuietHours(text: string, option = '--quiet-hours'): QuietWindow[] {
  try {
    return windowsOf(readQuietHours(text));
  } catch (error) {
    if (error instanceof RangeError) throw new UsageError(`${option}: ${error.message}`);
    throw error;
  }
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
  const minutes = minuteOf(trimmed);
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
