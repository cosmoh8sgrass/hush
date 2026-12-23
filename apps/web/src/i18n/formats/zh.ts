import { runsOf } from '@u1-hush/core';
import { formatBytes, formatClock, formatClockTick, formatCompact, formatNumber, localDayIndex } from '../../lib/format';
import type { Formats } from './en';

const DAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

const list = (items: readonly string[]): string => (items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join('、')}和${items.at(-1)}`);

const date = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'short', timeZone: 'UTC' });
const day = (epochMs: number, utcOffsetMinutes: number): string => date.format(new Date(epochMs + utcOffsetMinutes * 60_000));

/** "45 秒", "11 分钟", "1 小时 16 分钟". Rounded like the English one. */
function duration(seconds: number): string {
  const s = Math.abs(seconds);
  if (!Number.isFinite(s)) return '未知';
  if (s < 59.5) return `${Math.round(s)} 秒`;
  const minutes = Math.round(s / 60);
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  return [h > 0 ? `${h} 小时` : '', m > 0 ? `${m} 分钟` : ''].filter(Boolean).join(' ');
}

export const zh: Formats = {
  number: formatNumber,
  decimal: (value, digits) => value.toFixed(digits),
  compact: formatCompact,
  percent: (percent) => `${Math.abs(percent) < 10 ? Number(Math.abs(percent).toFixed(1)) : Math.round(Math.abs(percent))}%`,
  bytes: formatBytes,
  duration,
  durationWords: (seconds) => (Math.abs(seconds) < 30 ? '不到一分钟' : duration(Math.max(60, Math.abs(seconds)))),
  clock: formatClock,
  clockTick: formatClockTick,
  day,
  clockWithDay: (epochMs, referenceMs, offset) => {
    const clock = formatClock(epochMs, offset);
    return localDayIndex(epochMs, offset) === localDayIndex(referenceMs, offset) ? clock : `${day(epochMs, offset)} ${clock}`;
  },
  list,
  bands: (bands) => list(bands.map(({ from, to }) => `${from} 到 ${to}`)),
  days: (days) =>
    days.length === 7
      ? '每天'
      : list(
          runsOf(days).flatMap(([first, last]) => {
            const [from, to] = [DAYS[first] as string, DAYS[last] as string];
            if (first === last) return [from];
            return (first + 1) % 7 === last ? [from, to] : [`${from}到${to}`];
          }),
        ),
  before: (label) => `${label}：`,
  join: (...sentences) => sentences.join(''),
  gap: '',
  sentence: (words) => `${words}。`,
};
