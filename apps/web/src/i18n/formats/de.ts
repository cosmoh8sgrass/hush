import { runsOf } from '@u1-hush/core';
import { formatClock, formatClockTick, localDayIndex } from '../../lib/format';
import type { Formats } from './en';

const DAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

const number = (value: number): string => Math.round(value).toLocaleString('de-DE');
const decimal = (value: number, digits: number): string => value.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits });
/** At most one digit after the comma, and none that is zero. */
const short = (value: number): string => value.toLocaleString('de-DE', { maximumFractionDigits: 1 });
const list = (items: readonly string[]): string => (items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} und ${items.at(-1)}`);

const weekday = new Intl.DateTimeFormat('de-DE', { weekday: 'short', timeZone: 'UTC' });
const dayOfMonth = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const dayInFigures = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'numeric', timeZone: 'UTC' });
const shifted = (epochMs: number, utcOffsetMinutes: number): Date => new Date(epochMs + utcOffsetMinutes * 60_000);

/** "45 Sek.", "37 Min.", "4 Std. 12 Min.". Rounded like the English one. */
function duration(seconds: number): string {
  const s = Math.abs(seconds);
  if (!Number.isFinite(s)) return 'unbekannt';
  if (s < 59.5) return `${Math.round(s)}\u00a0Sek.`;
  const minutes = Math.round(s / 60);
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  return [h > 0 ? `${number(h)}\u00a0Std.` : '', m > 0 ? `${m}\u00a0Min.` : ''].filter(Boolean).join(' ');
}

/** "37 Minuten", "1 Stunde und 5 Minuten". */
function durationWords(seconds: number): string {
  const s = Math.abs(seconds);
  if (!Number.isFinite(s)) return 'unbekannt lange';
  if (s < 30) return 'weniger als eine Minute';
  const minutes = Math.round(s / 60);
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  return list([h === 0 ? '' : h === 1 ? '1 Stunde' : `${number(h)} Stunden`, m === 0 ? '' : m === 1 ? '1 Minute' : `${m} Minuten`].filter(Boolean));
}

function clockWithDay(epochMs: number, referenceMs: number, offset: number): string {
  const clock = formatClock(epochMs, offset);
  if (localDayIndex(epochMs, offset) === localDayIndex(referenceMs, offset)) return clock;
  const day = shifted(epochMs, offset);
  return `${clock} am ${weekday.format(day)}, ${dayOfMonth.format(day)}`;
}

export const de: Formats = {
  number,
  decimal,
  compact: (value) => (Math.abs(value) < 1000 ? number(value) : `${short(value / 1000)}k`),
  percent: (percent) => `${Math.abs(percent) < 10 ? short(Math.abs(percent)) : number(Math.abs(percent))}\u00a0%`,
  bytes: (bytes) => {
    if (bytes < 1024) return `${bytes}\u00a0B`;
    if (bytes < 1024 ** 2) return `${number(bytes / 1024)}\u00a0KB`;
    const mb = bytes / 1024 ** 2;
    if (mb < 1024) return `${mb < 10 ? decimal(mb, 1) : number(mb)}\u00a0MB`;
    return `${decimal(mb / 1024, 1)}\u00a0GB`;
  },
  duration,
  durationWords,
  clock: formatClock,
  clockTick: formatClockTick,
  day: (epochMs, offset) => `${weekday.format(shifted(epochMs, offset))} ${dayInFigures.format(shifted(epochMs, offset))}`,
  clockWithDay,
  list,
  bands: (bands) => list(bands.map(({ from, to }) => `${from} bis ${to}`)),
  days: (days) =>
    days.length === 7
      ? 'jeden Tag'
      : list(
          runsOf(days).flatMap(([first, last]) => {
            const [from, to] = [DAYS[first] as string, DAYS[last] as string];
            if (first === last) return [from];
            return (first + 1) % 7 === last ? [from, to] : [`${from} bis ${to}`];
          }),
        ),
  before: (label) => `${label}:`,
  join: (...sentences) => sentences.filter((sentence) => sentence !== '').join(' '),
  gap: ' ',
  sentence: (words) => `${words.charAt(0).toUpperCase()}${words.slice(1)}.`,
};
