import { weekday, type LayerPlan, type QuietWindow } from '@u1-hush/core';
import { localDayIndex, localDayStart, parseClock } from './format';

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/** A stretch of consecutive layers printed at one level. Times are seconds from print start. */
export interface LevelRun {
  level: string;
  start: number;
  end: number;
  firstLayer: number;
  lastLayer: number;
}

/** Collapse the per-layer plan into stretches, so 300 layers draw as a handful of blocks. */
export function levelRuns(layers: readonly LayerPlan[]): LevelRun[] {
  const runs: LevelRun[] = [];
  for (const layer of layers) {
    const last = runs[runs.length - 1];
    if (last && last.level === layer.level) {
      last.end = layer.endTime;
      last.lastLayer = layer.index;
    } else {
      runs.push({
        level: layer.level,
        start: layer.startTime,
        end: layer.endTime,
        firstLayer: layer.index,
        lastLayer: layer.index,
      });
    }
  }
  return runs;
}

export interface WindowOccurrence {
  start: number;
  end: number;
  window: QuietWindow;
}

/**
 * Every occurrence of the quiet windows that overlaps a span of real time.
 * A window whose end is not after its start wraps past midnight.
 */
export function windowOccurrences(
  windows: readonly QuietWindow[],
  fromMs: number,
  toMs: number,
  utcOffsetMinutes: number,
): WindowOccurrence[] {
  const found: WindowOccurrence[] = [];
  if (!(toMs > fromMs)) return found;
  // One day earlier than the span, to catch a window that began yesterday evening.
  const firstDay = localDayIndex(fromMs, utcOffsetMinutes) - 1;
  const lastDay = localDayIndex(toMs, utcOffsetMinutes);
  for (const window of windows) {
    const startMinutes = parseClock(window.start);
    const endMinutes = parseClock(window.end);
    if (startMinutes === null || endMinutes === null) continue;
    const length = endMinutes > startMinutes ? endMinutes - startMinutes : endMinutes + 1440 - startMinutes;
    for (let day = firstDay; day <= lastDay; day += 1) {
      if (window.days && !window.days.includes(weekday(day))) continue;
      const start = localDayStart(day, utcOffsetMinutes) + startMinutes * MINUTE_MS;
      const end = start + length * MINUTE_MS;
      if (end > fromMs && start < toMs) found.push({ start, end, window });
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

/** Total length of a set of daily windows in minutes, capped at a full day. */
export function windowMinutes(window: QuietWindow): number | null {
  const start = parseClock(window.start);
  const end = parseClock(window.end);
  if (start === null || end === null) return null;
  return Math.min(DAY_MS / MINUTE_MS, end > start ? end - start : end + 1440 - start);
}

export interface PlacedLabel<T> {
  item: T;
  /** Left edge of the label box. */
  x: number;
  row: number;
}

/**
 * Lay out labels along an axis without overlap. Each label is centred on its anchor,
 * pushed inside the axis, and put on the first row where it fits. A label that fits on
 * no row is left out: its mark is still drawn and the table view lists it.
 */
export function placeLabels<T>(
  items: ReadonlyArray<{ item: T; anchor: number; width: number }>,
  axisWidth: number,
  rows: number,
  gap = 8,
): PlacedLabel<T>[] {
  const rowEnds: number[] = Array.from({ length: Math.max(1, rows) }, () => -Infinity);
  const placed: PlacedLabel<T>[] = [];
  for (const { item, anchor, width } of [...items].sort((a, b) => a.anchor - b.anchor)) {
    if (width > axisWidth) continue;
    const x = Math.min(Math.max(0, anchor - width / 2), axisWidth - width);
    const row = rowEnds.findIndex((end) => x >= end + gap);
    if (row === -1) continue;
    rowEnds[row] = x + width;
    placed.push({ item, x, row });
  }
  return placed;
}
