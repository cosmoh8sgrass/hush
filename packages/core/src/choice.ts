/**
 * From options and predicted layer times to a plan: which levels are in play, which layers use
 * them, and how far limits are loosened for a finish time. The engine and the preview both plan
 * here, so they agree.
 */
import { AS_SLICED, parseWindows, planAbTest, planAllQuiet, planQuietHours } from './schedule.js';
import type { AbPlan, LayerTimes, LevelTimes, QuietPlan, WindowSpan } from './schedule.js';
import { AT_EVENING, LOOSEST, loosen, loosenedTimes, positionOf, tightestInTime } from './tune.js';
import type { HushOptions, QuietPolicy } from './types.js';

export interface LevelChoice {
  /** The limits in play, the quietest first. */
  policies: QuietPolicy[];
  /** Empty when the whole print is quiet. */
  windows: WindowSpan[];
}

/** When and how a print runs, with every default filled in. */
export interface PlanSettings {
  abTest: boolean;
  startAt: number;
  utcOffsetMinutes: number;
  marginMinutes: number;
}

/** The print without its layers' quiet times. */
export type SlicedTimes = Pick<LayerTimes, 'lead' | 'normal' | 'tail'>;

export interface PrintPlan extends QuietPlan {
  policies: QuietPolicy[];
  /** Null outside an A/B test. */
  blocks: AbPlan['blocks'] | null;
}

function loudness(policy: QuietPolicy): number {
  return (policy.accel ?? Infinity) + (policy.travelSpeed ?? Infinity) / 1000;
}

/** An A/B test compares levels with none, so it takes no notice of quiet hours. */
export function chooseLevels(
  { level, quietHours = [], abTest, abLevels = [] }: Pick<HushOptions, 'level' | 'quietHours' | 'abTest' | 'abLevels'>,
  policyOf: (level: HushOptions['level']) => QuietPolicy,
): LevelChoice {
  if (abTest && abLevels.length > 0) return { policies: abLevels.map(policyOf).sort((a, b) => loudness(a) - loudness(b)), windows: [] };
  if (abTest || quietHours.length === 0) return { policies: [policyOf(level)], windows: [] };
  const byId = new Map<string, QuietPolicy>();
  const idOf = (asked: HushOptions['level']): string => (typeof asked === 'string' ? asked : asked.id);
  for (const window of quietHours) {
    const asked = window.level ?? level;
    if (!byId.has(idOf(asked))) byId.set(idOf(asked), policyOf(asked));
  }
  const policies = [...byId.values()].sort((a, b) => loudness(a) - loudness(b));
  return { policies, windows: parseWindows(quietHours, (window) => policies.indexOf(byId.get(idOf(window.level ?? level)) as QuietPolicy)) };
}

export function planPrint(sliced: SlicedTimes, levels: LevelTimes[], { policies, windows }: LevelChoice, settings: PlanSettings): PrintPlan {
  const times: LayerTimes = { ...sliced, levels };
  if (settings.abTest) return { ...planAbTest(times), policies };
  const plan = windows.length === 0 ? planAllQuiet(times) : planQuietHours(times, settings.startAt, windows, settings.utcOffsetMinutes, settings.marginMinutes);
  return { ...plan, policies, blocks: null };
}

/** Seconds a print may take, start to end. */
export function secondsAllowed(slicedSeconds: number, startAt: number, { finishBy, addAtMost, abTest }: Pick<HushOptions, 'finishBy' | 'addAtMost' | 'abTest'>): number {
  if (abTest) return Infinity;
  if (addAtMost !== undefined) return slicedSeconds + addAtMost;
  return finishBy === undefined ? Infinity : (finishBy - startAt) / 1000;
}

/** Finishing this much before the time aimed for is near enough, in seconds. */
export function nearEnough(totalSeconds: number): number {
  return Math.max(20, totalSeconds * 0.003);
}

/** What a print took at one position. */
interface Known {
  position: number;
  seconds: number;
}

/**
 * Looks for the tightest limits that finish in time. `next` gives a plan to try and `tell` takes
 * what simulating it said. Every try lies between a position known to be late and one known to be
 * in time, where the estimate has been bent to run through both. In a print that was sliced slowly the
 * loosest limits take next to no time, whatever the estimate says, and it would creep: then the
 * next try is halfway.
 */
export class DeadlineSearch {
  /** Seconds from print start to aim for. */
  readonly target: number;
  private readonly slicedTotal: number;
  private late: Known;
  private ok: Known;
  private creeping = false;

  /** `asked`: seconds the print takes with the limits as they are, which is too long. `limit`: seconds it may take, best with `margin` to spare. */
  constructor(
    private readonly sliced: SlicedTimes,
    private readonly levels: LevelTimes[],
    private readonly choice: LevelChoice,
    private readonly settings: PlanSettings,
    asked: number,
    private readonly limit: number,
    margin: number,
  ) {
    this.slicedTotal = sliced.lead + sliced.normal.reduce((sum, seconds) => sum + seconds, 0) + sliced.tail;
    const early = limit - margin;
    this.target = this.slicedTotal <= early ? early : limit;
    this.late = { position: Math.min(...choice.policies.map(positionOf)), seconds: asked };
    this.ok = { position: LOOSEST, seconds: this.slicedTotal };
  }

  /** Without slowing anything the print makes it. */
  get possible(): boolean {
    return this.slicedTotal <= this.limit;
  }

  /** The plan at a position. `gain`: how much more time the print gains than the estimate says, as a factor. */
  private at(position: number, gain = 1): PrintPlan {
    const { normal, tail } = this.sliced;
    const scaled = (sliced: number, quiet: number): number => sliced + (quiet - sliced) * gain;
    const levels = this.choice.policies.map((policy, i) => {
      const { quiet, quietTail } = loosenedTimes(normal, tail, this.levels[i] as LevelTimes, policy, position);
      return { quiet: quiet.map((seconds, layer) => scaled(normal[layer] as number, seconds)), quietTail: scaled(tail, quietTail) };
    });
    return planPrint(this.sliced, levels, { ...this.choice, policies: this.choice.policies.map((policy) => loosen(policy, position)) }, this.settings);
  }

  /** For a print that is late even as sliced: no quieter than Evening, so it is not much later still. */
  leastLate(): PrintPlan {
    return this.late.position >= AT_EVENING ? planPrint(this.sliced, this.levels, this.choice, this.settings) : this.at(AT_EVENING);
  }

  next(): { position: number; plan: PrintPlan } {
    const { late, ok } = this;
    const from = this.at(late.position).totalSeconds;
    const to = this.at(ok.position).totalSeconds;
    const bend = from > to ? (late.seconds - ok.seconds) / (from - to) : 1;
    const secondsAt = (position: number): number => ok.seconds + (this.at(position).totalSeconds - to) * bend;
    // Aimed at the middle of what is near enough, so the estimate may be off either way.
    const position = this.creeping
      ? (late.position + ok.position) / 2
      : tightestInTime(late.position, ok.position, this.target - nearEnough(this.target) / 2, secondsAt);
    const estimated = this.at(position).totalSeconds - this.slicedTotal;
    return { position, plan: this.at(position, estimated > 1 ? (secondsAt(position) - this.slicedTotal) / estimated : 1) };
  }

  tell(position: number, seconds: number): void {
    const before = seconds <= this.target ? this.ok : this.late;
    this.creeping = Math.abs(this.target - seconds) > Math.abs(this.target - before.seconds) * 0.75;
    if (seconds <= this.target) this.ok = { position, seconds };
    else this.late = { position, seconds };
  }
}

export function isQuiet(plan: QuietPlan): boolean {
  return plan.level.some((level) => level !== AS_SLICED);
}
