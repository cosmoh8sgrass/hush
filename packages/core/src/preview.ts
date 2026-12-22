/**
 * What a choice of level, hours and start time would do, worked out from predicted layer times
 * alone. It takes well under a millisecond, so a page can answer while a handle is being dragged.
 *
 * `HushSession.run` makes its plan with the same functions from the same times, so both pick the
 * same quiet layers. It then simulates the file it wrote. The only thing a preview does not see is
 * the layer boundary where the level changes, which is worth seconds in a print of hours.
 */
import { QUIET_ORDER } from './levels.js';
import { parseWindows, planAbTest, planAllQuiet, planQuietHours } from './schedule.js';
import type { LayerTimes, QuietPlan } from './schedule.js';
import type { HushOptions, LevelId } from './types.js';

export type QuietLevel = Exclude<LevelId, 'normal'>;

/** Layer times of one file: as sliced, and at each quiet level worked out so far. */
export interface PrintTimes extends Pick<LayerTimes, 'lead' | 'normal' | 'tail'> {
  quiet: Partial<Record<QuietLevel, Required<Pick<LayerTimes, 'quiet' | 'quietTail'>>>>;
}

export interface PreviewStretch {
  quiet: boolean;
  /** 0-based, inclusive. */
  firstLayer: number;
  lastLayer: number;
  /** Seconds from print start. */
  start: number;
  end: number;
}

export interface Preview {
  /** The level the quiet layers use: the one asked for, or a louder one that makes the deadline. */
  level: QuietLevel;
  /** Stretches of layers, in order. They cover every layer. */
  stretches: PreviewStretch[];
  /** Seconds, start routine and end included. */
  before: number;
  after: number;
  quietSeconds: number;
  /** Null without a deadline. */
  deadlineMet: boolean | null;
}

export type PreviewOptions = Pick<HushOptions, 'quietHours' | 'finishBy' | 'abTest'> & {
  level: QuietLevel;
  startAt: number;
  utcOffsetMinutes: number;
  marginMinutes: number;
};

function sum(values: ReadonlyArray<number>): number {
  let total = 0;
  for (const value of values) total += value;
  return total;
}

/** Null when the times at a level it needs are not known yet. */
export function previewPlan(times: PrintTimes, options: PreviewOptions): Preview | null {
  const { lead, normal, tail } = times;
  const windows = options.abTest ? [] : parseWindows(options.quietHours ?? []);
  const deadline = options.abTest ? undefined : options.finishBy;
  const before = lead + sum(normal) + tail;

  const planAt = ({ quiet, quietTail }: { quiet: number[]; quietTail: number }): QuietPlan => {
    const at: LayerTimes = { lead, normal, quiet, tail };
    const made = options.abTest
      ? planAbTest(at)
      : windows.length === 0
        ? planAllQuiet(at)
        : planQuietHours(at, options.startAt, windows, options.utcOffsetMinutes, options.marginMinutes);
    return { quiet: made.quiet, totalSeconds: made.totalSeconds + (made.quiet[made.quiet.length - 1] ? quietTail - tail : 0) };
  };

  const chain = deadline === undefined ? [options.level] : QUIET_ORDER.slice(QUIET_ORDER.indexOf(options.level));
  let level = options.level;
  let quiet: number[] = [];
  let plan: QuietPlan | null = null;
  for (const candidate of chain) {
    const known = times.quiet[candidate];
    if (!known) return null;
    level = candidate;
    quiet = known.quiet;
    plan = planAt(known);
    if (deadline === undefined || options.startAt + plan.totalSeconds * 1000 <= deadline || !plan.quiet.includes(true)) break;
  }
  if (!plan) return null;

  const stretches: PreviewStretch[] = [];
  let at = lead;
  let quietSeconds = 0;
  plan.quiet.forEach((isQuiet, i) => {
    const seconds = (isQuiet ? quiet[i] : normal[i]) as number;
    const last = stretches[stretches.length - 1];
    if (last && last.quiet === isQuiet) {
      last.lastLayer = i;
      last.end = at + seconds;
    } else {
      stretches.push({ quiet: isQuiet, firstLayer: i, lastLayer: i, start: at, end: at + seconds });
    }
    at += seconds;
    if (isQuiet) quietSeconds += seconds;
  });
  return {
    level,
    stretches,
    before,
    after: plan.totalSeconds,
    quietSeconds,
    deadlineMet: deadline === undefined ? null : options.startAt + plan.totalSeconds * 1000 <= deadline,
  };
}
