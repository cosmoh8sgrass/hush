import { localDayIndex, localDayStart } from './format';

const MINUTE_MS = 60_000;

/** Evenly spaced round numbers from zero that cover `max`: 0, 10, 20, 30. */
export function niceTicks(max: number, target = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const rough = max / Math.max(1, target);
  const power = 10 ** Math.floor(Math.log10(rough));
  const fraction = rough / power;
  const step = (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * power;
  const ticks: number[] = [];
  for (let i = 0; i * step < max + step * 0.999; i += 1) ticks.push(Number((i * step).toPrecision(12)));
  return ticks;
}

export interface TimeUnit {
  /** Seconds per unit. */
  seconds: number;
  short: 's' | 'min' | 'h';
  plural: 'Seconds' | 'Minutes' | 'Hours';
}

/** The unit that keeps axis numbers small: hours for long totals, seconds for short ones. */
export function timeUnitFor(maxSeconds: number): TimeUnit {
  if (maxSeconds >= 2 * 3600) return { seconds: 3600, short: 'h', plural: 'Hours' };
  if (maxSeconds >= 120) return { seconds: 60, short: 'min', plural: 'Minutes' };
  return { seconds: 1, short: 's', plural: 'Seconds' };
}

const CLOCK_STEPS_MINUTES = [1, 2, 5, 10, 15, 30, 60, 120, 180, 240, 360, 720, 1440];

export interface ClockTick {
  at: number;
  /** True for local midnight, where the axis also names the new day. */
  midnight: boolean;
}

/**
 * Ticks on round wall-clock times (on the hour, on the half hour) between two instants.
 * Picks the finest step that yields at most `maxTicks`.
 */
export function clockTicks(fromMs: number, toMs: number, utcOffsetMinutes: number, maxTicks: number): ClockTick[] {
  if (!(toMs > fromMs)) return [];
  const limit = Math.max(2, Math.floor(maxTicks));
  const spanMinutes = (toMs - fromMs) / MINUTE_MS;
  const step =
    CLOCK_STEPS_MINUTES.find((s) => spanMinutes / s + 1 <= limit) ??
    Math.ceil(spanMinutes / limit / 1440) * 1440;
  const stepMs = step * MINUTE_MS;
  // Steps are counted from local midnight so that ticks land on 22:00, not 22:07.
  const dayStart = localDayStart(localDayIndex(fromMs, utcOffsetMinutes), utcOffsetMinutes);
  const first = dayStart + Math.ceil((fromMs - dayStart) / stepMs) * stepMs;
  const ticks: ClockTick[] = [];
  for (let at = first; at <= toMs; at += stepMs) {
    const sinceMidnight = at - localDayStart(localDayIndex(at, utcOffsetMinutes), utcOffsetMinutes);
    ticks.push({ at, midnight: sinceMidnight === 0 });
  }
  return ticks;
}
