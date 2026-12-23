import type { JoltCount, LayerPlan } from '@u1-hush/core';
import { ENGLISH, type ToolWords } from '../i18n/tool';

/** "6,841 jolts become 12." Null when the print has none to lose. */
export function joltSentence({ before, after }: JoltCount, { answer: { jolts: t }, format }: Pick<ToolWords, 'answer' | 'format'> = ENGLISH): string | null {
  if (before === 0) return null;
  if (after >= before) return t.same(format.number(before));
  return after === 0 ? t.none(format.number(before)) : t.fewer(format.number(before), format.number(after));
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
