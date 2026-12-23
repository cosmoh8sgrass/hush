/**
 * What a choice of level, hours and start time would do, worked out from predicted layer times
 * alone. It takes well under a millisecond, so a page can answer while a handle is being dragged.
 *
 * `HushSession.run` makes its plan with the same functions from the same times, so both pick the
 * same quiet layers. It then simulates the file it wrote. A preview does not see the layer
 * boundary where the level changes, which is worth seconds in a print of hours. For limits
 * loosened to a finish time it shows the estimate the engine starts from.
 */
import { DeadlineSearch, chooseLevels, isQuiet, planPrint, secondsAllowed } from './choice.js';
import type { PlanSettings, SlicedTimes } from './choice.js';
import { LEVELS } from './levels.js';
import { AS_SLICED } from './schedule.js';
import type { PrintPause } from './pauses.js';
import type { LevelTimes } from './schedule.js';
import type { HushOptions, QuietPolicy } from './types.js';

/** What a layer sounds like comes down to how often the toolhead starts and stops hard in it. */
export interface HardStarts {
  /** Of each layer. */
  hardStarts: number[];
}

/** Layer times of one file: as sliced, and at each quiet level worked out so far, by the id of its policy. */
export interface PrintTimes extends SlicedTimes, HardStarts {
  /** Layers in which the file pauses the print, one entry for each pause. */
  pauses?: readonly number[];
  /** Layers in which the print changes tools, one entry for each change. */
  toolChanges?: readonly number[];
  quiet: Partial<Record<string, LevelTimes & HardStarts>>;
}

export interface PreviewStretch {
  quiet: boolean;
  /** Policy id, 'normal' for layers left as sliced. */
  level: string;
  /** 0-based, inclusive. */
  firstLayer: number;
  lastLayer: number;
  /** Seconds from print start. */
  start: number;
  end: number;
}

export interface Preview {
  /** The limits in play, the quietest first, loosened when the finish time needs it. */
  policies: QuietPolicy[];
  loosened: boolean;
  /** Stretches of layers, in order. They cover every layer. */
  stretches: PreviewStretch[];
  /** Seconds, start routine and end included. */
  before: number;
  after: number;
  quietSeconds: number;
  /** Hard starts and stops in the quiet layers, as sliced and with the plan. Null for limits loosened here: how many they leave takes a simulation. */
  hardStarts: { before: number; after: number } | null;
  pauses: PrintPause[];
  /** How often the print changes tools, and how often in the quiet layers. */
  toolChanges: { all: number; quiet: number };
  /** Null without a deadline. */
  deadlineMet: boolean | null;
}

export type PreviewOptions = Pick<HushOptions, 'level' | 'quietHours' | 'finishBy' | 'addAtMost' | 'abTest' | 'abLevels'> & Omit<PlanSettings, 'abTest'>;

/** Null when the times at a level it needs are not known yet. */
export function previewPlan(times: PrintTimes, options: PreviewOptions): Preview | null {
  const { startAt, utcOffsetMinutes, marginMinutes, abTest = false } = options;
  const settings: PlanSettings = { startAt, utcOffsetMinutes, marginMinutes, abTest };
  const choice = chooseLevels(options, (level) => (typeof level === 'string' ? LEVELS[level] : level));
  const levels: Array<LevelTimes & HardStarts> = [];
  for (const { id } of choice.policies) {
    const known = times.quiet[id];
    if (!known) return null;
    levels.push(known);
  }
  const before = times.lead + times.normal.reduce((sum, seconds) => sum + seconds, 0) + times.tail;
  const limit = secondsAllowed(before, startAt, options);

  let plan = planPrint(times, levels, choice, settings);
  if (isQuiet(plan) && plan.totalSeconds > limit) {
    const search = new DeadlineSearch(times, levels, choice, settings, plan.totalSeconds, limit, options.addAtMost === undefined ? marginMinutes * 60 : 0);
    plan = search.possible ? search.next().plan : search.leastLate();
  }

  const stretches: PreviewStretch[] = [];
  let at = times.lead;
  let quietSeconds = 0;
  const hardStarts = { before: 0, after: 0 };
  const pauses: PrintPause[] = [];
  // Times of the plan's own limits: loosened ones take a share of the time gained.
  plan.level.forEach((level, i) => {
    const seconds = plan.seconds[i] as number;
    const id = level === AS_SLICED ? 'normal' : (plan.policies[level] as QuietPolicy).id;
    const last = stretches[stretches.length - 1];
    if (last && last.level === id) {
      last.lastLayer = i;
      last.end = at + seconds;
    } else {
      stretches.push({ quiet: level !== AS_SLICED, level: id, firstLayer: i, lastLayer: i, start: at, end: at + seconds });
    }
    for (const layer of times.pauses ?? []) if (layer === i) pauses.push({ layer, at, quiet: level !== AS_SLICED });
    at += seconds;
    if (level === AS_SLICED) return;
    quietSeconds += seconds;
    hardStarts.before += times.hardStarts[i] as number;
    hardStarts.after += (levels[level] as HardStarts).hardStarts[i] as number;
  });
  const { toolChanges = [] } = times;
  const loosened = plan.policies.some((policy, i) => policy !== choice.policies[i]);
  return {
    policies: plan.policies,
    loosened,
    stretches,
    before,
    after: plan.totalSeconds,
    quietSeconds,
    hardStarts: loosened ? null : hardStarts,
    pauses,
    toolChanges: { all: toolChanges.length, quiet: toolChanges.filter((layer) => plan.level[layer] !== AS_SLICED).length },
    deadlineMet: abTest || options.finishBy === undefined ? null : plan.totalSeconds <= limit,
  };
}
