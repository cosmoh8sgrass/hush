import { bandsText, dayWords } from '@u1-hush/core';
import {
  formatBytes, formatClock, formatClockTick, formatClockWithDay, formatCompact, formatDay, formatDuration, formatDurationWords, formatNumber, formatPercent,
} from '../../lib/format';

/** How a language writes numbers and times. */
export const en = {
  /** Whole, with its thousands apart. */
  number: formatNumber as (value: number) => string,
  decimal: (value: number, digits: number): string => value.toFixed(digits),
  /** Of an axis, where it has to be short. */
  compact: formatCompact as (value: number) => string,
  percent: formatPercent as (percent: number) => string,
  bytes: formatBytes as (bytes: number) => string,
  /** Short, for a table: "4 h 12 min". */
  duration: formatDuration as (seconds: number) => string,
  /** For a sentence: "37 minutes". */
  durationWords: formatDurationWords as (seconds: number) => string,
  clock: formatClock as (epochMs: number, utcOffsetMinutes: number) => string,
  clockTick: formatClockTick as (epochMs: number, utcOffsetMinutes: number) => string,
  /** Of an axis. */
  day: formatDay as (epochMs: number, utcOffsetMinutes: number) => string,
  /** The day is named only when it is another one than that of the reference. */
  clockWithDay: formatClockWithDay as (epochMs: number, referenceMs: number, utcOffsetMinutes: number) => string,
  list: (items: readonly string[]): string => (items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`),
  bands: bandsText,
  /** Days of the week, 0 for Monday: "Mon to Thu". */
  days: dayWords,
  /** A word in front of what it names. */
  before: (label: string): string => `${label}:`,
  /** Whole sentences one after the other. */
  join: (...sentences: readonly string[]): string => sentences.filter((sentence) => sentence !== '').join(' '),
  /** What keeps two of them apart when one is bold or a button, so that they cannot be joined. */
  gap: ' ',
  /** A few words as a sentence of their own. */
  sentence: (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}.`,
};

export type Formats = typeof en;
