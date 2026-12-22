import type { HushReport, LayerPlan } from '@u1-hush/core';
import { formatNumber } from './format';

/** What the page calls a hard start or stop (`HARD_CHANGE` and `HARD_ACCEL` of the simulator). */
export const JOLT_NOTE = 'A jolt is a start or stop that changes the head’s speed by more than 100 mm/s at more than 5,000 mm/s², the kind a table passes on. Softer ones remain.';

export interface JoltCount {
  before: number;
  after: number;
}

/** Jolts in the quiet layers, as sliced and with Hush. */
export function joltsOf({ layers }: Pick<HushReport, 'layers'>): JoltCount {
  const count = { before: 0, after: 0 };
  for (const layer of layers) {
    if (layer.level === 'normal') continue;
    count.before += layer.sliced.hardStarts;
    count.after += layer.hardStarts;
  }
  return count;
}

/** "6,841 jolts become 12." Null when the print has none to lose. */
export function joltSentence({ before, after }: JoltCount): string | null {
  if (before === 0) return null;
  if (after >= before) return `${formatNumber(before)} jolts, as many as sliced.`;
  return `${formatNumber(before)} jolts become ${after === 0 ? 'none' : formatNumber(after)}.`;
}

export interface JoltColumn {
  quiet: boolean;
  level: string;
  firstLayer: number;
  lastLayer: number;
  /** Seconds from print start. */
  start: number;
  end: number;
  /** Jolts a minute. */
  before: number;
  after: number;
}

/** Layers side by side on the clock, those too short to see joined with their neighbours. `shortest` in seconds. */
export function joltColumns(layers: readonly LayerPlan[], shortest: number): JoltColumn[] {
  const columns: JoltColumn[] = [];
  let group: LayerPlan[] = [];
  const close = (): void => {
    const [first] = group;
    const last = group[group.length - 1];
    if (!first || !last) return;
    const sum = (of: (layer: LayerPlan) => number): number => group.reduce((total, layer) => total + of(layer), 0);
    const perMinute = (jolts: number, seconds: number): number => (seconds > 0 ? (jolts * 60) / seconds : 0);
    columns.push({
      quiet: first.level !== 'normal',
      level: first.level,
      firstLayer: first.index,
      lastLayer: last.index,
      start: first.startTime,
      end: last.endTime,
      before: perMinute(sum((l) => l.sliced.hardStarts), sum((l) => l.sliced.seconds)),
      after: perMinute(sum((l) => l.hardStarts), last.endTime - first.startTime),
    });
    group = [];
  };
  for (const layer of layers) {
    const first = group[0];
    if (first && (first.level !== layer.level || layer.startTime - first.startTime >= shortest)) close();
    group.push(layer);
  }
  close();
  return columns;
}
