/**
 * The whole job: read a sliced file, decide which layers are quiet, rewrite them and
 * report what it costs. The simulator is passed in so this can be tested without it.
 */
import { indexGcode, mergeStats, simulate } from '@u1-hush/sim';
import type { GcodeIndex, MotionStats, PlannedMove, Simulation } from '@u1-hush/sim';
import { DeadlineSearch, chooseLevels, isQuiet, nearEnough, planPrint, secondsAllowed } from './choice.js';
import type { PlanSettings, PrintPlan, SlicedTimes } from './choice.js';
import { BREAKS_OFF, breaksOff } from './complete.js';
import { HushError } from './errors.js';
import { daysText } from './hours.js';
import { MoveSorter, aboveCaps as movesAboveCaps, secondsWithin } from './exposure.js';
import type { SortedMoves } from './exposure.js';
import { LEVELS, QUIET_ORDER, isIdentityPolicy, validatePolicy, joinBands } from './levels.js';
import { isHushed } from './marker.js';
import { ProgressClock, retime } from './retime.js';
import { allLayers, emptyEdits, rewrite } from './rewrite.js';
import { AS_SLICED, levelDuring } from './schedule.js';
import { pauseNote, type PrintPause } from './pauses.js';
import type { HardStarts, PrintTimes } from './preview.js';
import type { LevelTimes } from './schedule.js';
import type {
  AbBlock,
  BudgetOutcome,
  FinishByOutcome,
  HushDeps,
  HushOptions,
  HushReport,
  HushResult,
  HushWarning,
  LayerPlan,
  PrintSummary,
  QuietLevelId,
  QuietPolicy,
  RewriteResult,
  SwitchPoint,
} from './types.js';
import { unhush } from './unhush.js';

const DEFAULT_DEPS: HushDeps = { indexGcode, simulate, mergeStats };

export const DEFAULT_MARGIN_MINUTES = 10;

/** The meter needs four normal and four quiet blocks to call an A/B result with confidence. */
const AB_ENOUGH_BLOCKS = 8;

/**
 * Filaments whose profiles rely on moving air: they soften at low temperature, so a
 * closed, still chamber makes overhangs and small layers droop. Matched on the base
 * type, so "PLA-CF" and "PLA Silk" count as PLA.
 */
const RELIES_ON_COOLING = new Set(['PLA', 'PHA', 'TPU', 'TPE', 'PVA', 'BVOH', 'EVA', 'PE']);

/** The auxiliary fan ceiling used when switching it off is not safe: the Night value. */
const CAUTIOUS_AUX_FAN = 0.5;

/** Files simulated at most while limits are loosened for a finish time. The first is usually within minutes. */
const MOST_TRIES = 5;
/** Seconds a print has to gain for loosened limits to be worth having. */
const WORTH_LOOSENING = 20;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function two(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** "06:42 on Tuesday" on the user's wall clock. */
function clockText(ms: number, utcOffsetMinutes: number): string {
  const d = new Date(ms + utcOffsetMinutes * 60_000);
  return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())} on ${WEEKDAYS[d.getUTCDay()] as string}`;
}

/** "2026-12-21T22:15" on the user's wall clock, for the header block. */
function stampText(ms: number, utcOffsetMinutes: number): string {
  const d = new Date(ms + utcOffsetMinutes * 60_000);
  return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}T${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
}

function minutesText(minutes: number): string {
  return minutes === 1 ? '1 minute' : `${minutes} minutes`;
}

/** Up to a tenth of a minute under ten, whole minutes above. */
function roundMinutes(seconds: number): number {
  const minutes = seconds / 60;
  return Math.abs(minutes) < 9.95 ? Math.round(minutes * 10) / 10 : Math.round(minutes);
}

/** "18 minutes before" or "40 minutes after": late times round up, so a miss is never reported as on time. */
function againstDeadline(finishAt: number, deadline: number): string {
  if (finishAt > deadline) return `${minutesText(Math.ceil((finishAt - deadline) / 60_000))} after`;
  return `${minutesText(Math.floor((deadline - finishAt) / 60_000))} before`;
}

function listText(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1] as string}`;
}

function coolingReliant(filamentTypes: string[]): string[] {
  const found: string[] = [];
  for (const type of filamentTypes) {
    const base = (/^[A-Za-z]+/.exec(type.trim())?.[0] ?? '').toUpperCase();
    if (RELIES_ON_COOLING.has(base) && !found.includes(base)) found.push(base);
  }
  return found;
}

/** Which fan ceilings of a level to leave out. */
type FanOptions = Pick<HushOptions, 'limitAuxFan' | 'limitCoverFan'>;

function withFans(policy: QuietPolicy, { limitAuxFan, limitCoverFan }: FanOptions): QuietPolicy {
  if (limitAuxFan !== false && limitCoverFan !== false) return policy;
  return {
    ...policy,
    ...(limitAuxFan === false ? { auxFanMax: null } : {}),
    ...(limitCoverFan === false ? { coverFanMax: null } : {}),
  };
}

/**
 * The limits of a level for this file. The built-in Silent level switches the auxiliary fan off
 * "if the filament allows". A custom policy is the user's own decision and is applied as given.
 */
function policyFor(level: HushOptions['level'], meta: GcodeIndex['meta'], fans: FanOptions): QuietPolicy {
  if (typeof level !== 'string') {
    validatePolicy(level);
    return withFans(level, fans);
  }
  if (!QUIET_ORDER.includes(level)) {
    throw new RangeError(`"${String(level)}" is not a quiet level. Use "evening", "night", "silent" or a policy object.`);
  }
  const policy = withFans(LEVELS[level], fans);
  return keepsAuxFan(policy, meta) ? { ...policy, auxFanMax: CAUTIOUS_AUX_FAN } : policy;
}

function keepsAuxFan(policy: QuietPolicy, meta: GcodeIndex['meta']): boolean {
  return policy.auxFanMax !== null && policy.auxFanMax < CAUTIOUS_AUX_FAN && (meta.filamentTypes.length === 0 || coolingReliant(meta.filamentTypes).length > 0);
}

/** Said when a built-in level would have switched the auxiliary fan off. */
function auxFanWarning(level: QuietLevelId, meta: GcodeIndex['meta'], fans: FanOptions): HushWarning | null {
  const policy = withFans(LEVELS[level], fans);
  if (!keepsAuxFan(policy, meta)) return null;
  const why = meta.filamentTypes.length === 0 ? 'The file does not say which filament it uses' : `${listText(coolingReliant(meta.filamentTypes))} relies on the auxiliary fan for cooling`;
  return {
    code: 'aux-fan-kept',
    message: `${why}, so ${policy.label} limits ${meta.filamentTypes.length === 0 ? 'the auxiliary' : 'that'} fan to ${Math.round(CAUTIOUS_AUX_FAN * 100)} % instead of switching it off.`,
  };
}

/** "up to 152 mm/s travel, 118 mm/s printing and 1,660 mm/s² acceleration" */
function limitsText({ travelSpeed, printSpeed, accel }: QuietPolicy): string {
  const parts = [
    travelSpeed === null ? '' : `${travelSpeed} mm/s travel`,
    printSpeed === null ? '' : `${printSpeed} mm/s printing`,
    accel === null ? '' : `${accel.toLocaleString('en-US')} mm/s² acceleration`,
  ];
  return `up to ${listText(parts.filter(Boolean))}`;
}

/** Seconds after the last layer. */
function tailSeconds(sim: Simulation): number {
  const last = sim.layers[sim.layers.length - 1];
  return last ? sim.total.time - (last.startTime + last.stats.time) : 0;
}

/** Seconds of each layer, measured between layer starts so they add up to the simulator's clock. */
function layerSeconds(sim: Simulation): number[] {
  const out: number[] = [];
  for (let i = 0; i < sim.layers.length; i++) {
    const layer = sim.layers[i] as Simulation['layers'][number];
    const next = sim.layers[i + 1];
    out.push(next ? next.startTime - layer.startTime : layer.stats.time);
  }
  return out;
}

function layerHardStarts(sim: Simulation): number[] {
  return sim.layers.map(({ stats }) => stats.hardStarts);
}

/** A rewritten file and what its simulation saw. */
interface Final {
  rewrite: RewriteResult;
  after: Simulation;
  /** Outer walls protected in this file. */
  protect: boolean;
  /** Whether any light line was asked for. */
  dark: boolean;
  /** Null for the file as sliced. */
  sorted: SortedMoves | null;
  /** When each `M73` line is reached, in seconds from print start. Null for the file as sliced. */
  progress: number[] | null;
}

/** The print as sliced: one simulation that every set of options shares. */
interface Sliced extends SlicedTimes {
  before: Simulation;
}

/**
 * The whole print at one level: plain data, so a session on another thread can work it out.
 * Everything but the bytes is kept; `output` only for a file of ordinary size.
 */
export interface WholeRun {
  final: Omit<Final, 'rewrite'> & Omit<RewriteResult, 'output'>;
  quietSeconds: number[];
  headerNotes: string[];
  output: Uint8Array | null;
}

/** Above this size the rewritten copies of a file are made again when needed, not kept. */
const KEEP_OUTPUT_BYTES = 16 * 1024 * 1024;
/** Whole-print runs kept: three levels with outer walls protected or not, and an owner's own limits with a few tries before them. */
const KEEP_WHOLES = 10;

function wholeKey(policy: QuietPolicy, protect: boolean): string {
  return JSON.stringify([protect, policy]);
}

/** The same run, had the header at the top of the file been `header` lines longer and the layers, from line `body` on, `inLayers` lines more. */
function shiftLines(sim: Simulation, header: number, body: number, inLayers: number): Simulation {
  if (header === 0 && inLayers === 0) return sim;
  const moved = (line: number): number => line + header + (line >= body ? inLayers : 0);
  return {
    ...sim,
    toolChanges: sim.toolChanges.map((change) => ({ ...change, line: moved(change.line) })),
    warnings: sim.warnings.map((warning) => (warning.line === undefined ? warning : { ...warning, line: moved(warning.line) })),
  };
}

/** The simulation of `sim`'s motion, told about the file `source` that holds the same moves at other places. */
function reindexed(sim: Simulation, index: GcodeIndex): Simulation {
  return {
    ...sim,
    index,
    layers: sim.layers.map((layer, i) => {
      const span = index.layers[i];
      return span ? { ...layer, byteStart: span.byteStart, byteEnd: span.byteEnd, lineStart: span.lineStart, lineEnd: span.lineEnd } : layer;
    }),
  };
}

type MoveHook = (move: PlannedMove) => void;
type RunSimulation = (deps: HushDeps, bytes: Uint8Array, stage: string, hooks: MoveHook[], index?: GcodeIndex) => Simulation;

type Progress = (fraction: number) => void;
/** What decides, with the level, how the whole print at that level comes out. */
type WholeOptions = Pick<HushOptions, 'protectSurface'> & FanOptions;

const reporting =
  (onProgress?: Progress): RunSimulation =>
  (deps, bytes, _stage, hooks, index) =>
    deps.simulate(bytes, { ...(index ? { index } : {}), ...(onProgress ? { onProgress } : {}), onMove: fanOut(hooks) });
const simulateQuietly = reporting();

/** What a rewritten file is made with, besides the levels of its layers. */
interface Making {
  protect: boolean;
  headerNotes: string[];
  dark: boolean;
}

/** The header notes of a plain whole-print run, which is what an owner asks for most often after looking at the times. */
const WHOLE_PRINT_NOTES = ['mode=whole_print'];

/** Calls each of `hooks` with every move. */
function fanOut(hooks: MoveHook[]): MoveHook {
  return (move) => {
    for (const hook of hooks) hook(move);
  };
}

/**
 * Make a sliced Snapmaker U1 file quiet: for the whole print, or only for the layers that
 * fall inside the quiet hours. Returns the rewritten file and a report of what it costs.
 *
 * A file Hush has already processed is restored to its sliced form first, so running
 * Hush twice gives the same result as running it once with the second set of options.
 */
export function hush(source: Uint8Array, options: HushOptions, deps: HushDeps = DEFAULT_DEPS): HushResult {
  return new HushSession(source, deps).run(options);
}

/**
 * One file and what is already known about it. Reading the file, simulating it as sliced and
 * simulating it at a level are done once each, so a second set of options costs one simulation
 * at most, and for the whole print at a level seen before none. `run` gives exactly what
 * `hush` gives for the same options, whatever was asked before.
 */
export class HushSession {
  private readonly original: Uint8Array;
  private readonly index: GcodeIndex;
  private readonly wholes = new Map<string, WholeRun>();
  /** The moves Hush controls, counted in the print as sliced, for each way of protecting outer walls asked for so far. */
  private readonly beforeSorted = new Map<boolean, SortedMoves>();
  private slicedRun: Sliced | null = null;

  constructor(
    source: Uint8Array,
    private readonly deps: HushDeps = DEFAULT_DEPS,
  ) {
    this.original = isHushed(source) ? unhush(source) : source;
    this.index = deps.indexGcode(this.original);
  }

  /**
   * Refuse a file Hush should not touch, with the reason as a `HushError`. `force` lets a file for
   * another printer through, with a warning to pass on.
   */
  check(force: boolean): HushWarning[] {
    const { layers, meta } = this.index;
    // A file with no printer settings and no layers is not a slicer's output at all; calling it
    // "sliced for an unnamed printer" would send the owner to the wrong fix.
    if (layers.length === 0 && meta.printerModel === null && !meta.isU1) {
      throw new HushError(
        'not-sliced',
        'This does not look like a sliced print: it has no printer settings and no layers. Export the plate from your slicer as G-code and try again.',
      );
    }
    // Asked first: the settings that name the printer are at the end too, and are then missing with it.
    const warnings: HushWarning[] = [];
    if (breaksOff(this.original)) {
      if (!force) throw new HushError('breaks-off', BREAKS_OFF);
      warnings.push({ code: 'breaks-off', message: BREAKS_OFF });
    }
    if (meta.isU1) return warnings;
    const model = meta.printerModel ? `"${meta.printerModel}"` : 'an unnamed printer';
    if (!force) {
      throw new HushError(
        'not-u1',
        `This file was sliced for ${model}, not for a Snapmaker U1. Hush relies on the U1's firmware and would be guessing on another printer.`,
      );
    }
    warnings.push({
      code: 'not-u1',
      message: `This file was sliced for ${model}, not for a Snapmaker U1. It was processed anyway; the commands Hush adds and the predicted times assume U1 firmware.`,
    });
    return warnings;
  }

  /** Predicted seconds of every layer as sliced. Also counts what every later question needs, so none of them simulates the sliced print again. */
  slicedTimes(onProgress?: Progress): Omit<PrintTimes, 'quiet'> {
    const { lead, normal, tail, before } = this.sliced([false, true], reporting(onProgress));
    return { lead, normal, tail, hardStarts: layerHardStarts(before), pauses: before.pauses, toolChanges: before.toolChanges.map(({ layer }) => layer) };
  }

  /** Predicted seconds of every layer with the whole print at `level`. With `slicedTimes`, this is all a plan is made from. */
  quietTimes(level: HushOptions['level'], options: WholeOptions = {}, onProgress?: Progress): LevelTimes & HardStarts {
    return this.levelTimes(policyFor(level, this.index.meta, options), options.protectSurface ?? false, WHOLE_PRINT_NOTES, reporting(onProgress));
  }

  private levelTimes(policy: QuietPolicy, protect: boolean, headerNotes: string[], run: RunSimulation): LevelTimes & HardStarts {
    if (this.changesNothing(policy)) {
      const { normal, tail, before } = this.sliced([false, true], simulateQuietly);
      return { quiet: normal, quietTail: tail, hardStarts: layerHardStarts(before) };
    }
    const whole = this.whole(policy, protect, headerNotes, run);
    return { quiet: whole.quietSeconds, quietTail: tailSeconds(whole.final.after), hardStarts: layerHardStarts(whole.final.after) };
  }

  /**
   * Work out the whole print at `level` for a session of the same file on another thread, which
   * takes it with `learn`. This session forgets it, so its bytes can be moved there and not copied.
   * The print as sliced is not simulated for it. Null when `level` changes nothing.
   */
  handOver(level: HushOptions['level'], options: WholeOptions = {}, onProgress?: Progress): WholeRun | null {
    const policy = policyFor(level, this.index.meta, options);
    if (this.changesNothing(policy)) return null;
    const protect = options.protectSurface ?? false;
    const run = this.whole(policy, protect, WHOLE_PRINT_NOTES, reporting(onProgress));
    this.wholes.delete(wholeKey(policy, protect));
    return run;
  }

  /** Take what `handOver` gave for the same arguments. */
  learn(level: HushOptions['level'], options: WholeOptions, run: WholeRun): void {
    if (this.original.length > KEEP_OUTPUT_BYTES) run.output = null;
    this.keep(wholeKey(policyFor(level, this.index.meta, options), options.protectSurface ?? false), run);
  }

  /** Each stop of a slider for own limits is a run of its own, so the oldest make room. */
  private keep(key: string, run: WholeRun): void {
    this.wholes.delete(key);
    this.wholes.set(key, run);
    for (const oldest of this.wholes.keys()) {
      if (this.wholes.size <= KEEP_WHOLES) break;
      this.wholes.delete(oldest);
    }
  }

  private changesNothing(policy: QuietPolicy): boolean {
    return isIdentityPolicy(policy) || this.index.layers.length === 0;
  }

  private sliced(protects: readonly boolean[], run: RunSimulation): Sliced {
    const missing = [...new Set(protects)].filter((protect) => !this.beforeSorted.has(protect));
    if (this.slicedRun && missing.length === 0) return this.slicedRun;
    const { index } = this;
    const layerCount = index.layers.length;
    const sorters = missing.map((protect) => [protect, new MoveSorter(layerCount, protect, null)] as const);
    const before = run(
      this.deps,
      this.original,
      'Simulating the print as sliced',
      sorters.map(([, sorter]) => sorter.onMove),
      index,
    );
    for (const [protect, sorter] of sorters) this.beforeSorted.set(protect, sorter.finish());
    if (this.slicedRun) return this.slicedRun;
    if (before.layers.length !== layerCount) {
      throw new Error(`The simulator returned ${before.layers.length} layers for a file with ${layerCount}.`);
    }
    this.slicedRun = {
      before,
      normal: layerSeconds(before),
      lead: layerCount > 0 ? (before.layers[0] as Simulation['layers'][number]).startTime : before.total.time,
      tail: tailSeconds(before),
    };
    return this.slicedRun;
  }

  /** Rewrite with `levels` and simulate the result. */
  private build(levels: ReadonlyArray<QuietPolicy | null>, { protect, headerNotes, dark }: Making, stage: string, run: RunSimulation): Final {
    const layerCount = this.index.layers.length;
    const result = rewrite(this.original, this.index, levels, { protectSurface: protect, headerNotes, lightOff: dark });
    if (result.output === this.original) {
      const { before } = this.slicedRun as Sliced;
      return { rewrite: result, after: before, protect, dark, sorted: null, progress: null };
    }
    const sorter = new MoveSorter(layerCount, protect, levels);
    const clock = new ProgressClock(result.output);
    const after = run(this.deps, result.output, stage, [sorter.onMove, clock.onMove]);
    if (after.layers.length !== layerCount) {
      throw new Error(`The rewritten file has ${after.layers.length} layers and the sliced file has ${layerCount}.`);
    }
    return { rewrite: result, after, protect, dark, sorted: sorter.finish(), progress: clock.times(after.total.time) };
  }

  private whole(policy: QuietPolicy, protect: boolean, headerNotes: string[], run: RunSimulation): WholeRun {
    const key = wholeKey(policy, protect);
    const known = this.wholes.get(key);
    if (known) {
      this.keep(key, known);
      return known;
    }
    const { rewrite: made, ...final } = this.build(allLayers(this.index, policy), { protect, headerNotes, dark: false }, `Simulating the whole print at ${policy.label}`, run);
    const whole: WholeRun = {
      final: { ...final, edits: made.edits, endQuiet: made.endQuiet, darkened: made.darkened },
      quietSeconds: layerSeconds(final.after),
      headerNotes,
      output: made.output,
    };
    this.keep(key, whole);
    return whole;
  }

  /** The whole print at a level as a finished file. The header may say something else than when it was simulated, and the light may go off; the moves are the same. */
  private wholeFile(policy: QuietPolicy, making: Making, run: RunSimulation): Final {
    const { protect, headerNotes, dark } = making;
    const whole = this.whole(policy, protect, headerNotes, run);
    const { edits, endQuiet, darkened, ...final } = whole.final;
    if (final.progress === null) return { ...final, rewrite: { output: this.original, edits, endQuiet, darkened } };
    const same = !dark && whole.headerNotes.length === headerNotes.length && whole.headerNotes.every((note, i) => note === headerNotes[i]);
    if (same && whole.output) return { ...final, rewrite: { output: whole.output, edits, endQuiet, darkened } };
    const made = rewrite(this.original, this.index, allLayers(this.index, policy), { protectSurface: protect, headerNotes, lightOff: dark });
    const body = final.after.layers[0]?.lineStart ?? Infinity;
    const after = reindexed(shiftLines(final.after, headerNotes.length - whole.headerNotes.length, body, dark ? 1 : 0), this.deps.indexGcode(made.output));
    return { ...final, dark, after, rewrite: made };
  }

  run(options: HushOptions): HushResult {
    const startAt = options.startAt ?? Date.now();
    const utcOffsetMinutes = options.utcOffsetMinutes ?? -new Date(startAt).getTimezoneOffset();
    const marginMinutes = options.marginMinutes ?? DEFAULT_MARGIN_MINUTES;
    const ab = options.abTest === true;
    const { original, index, deps } = this;
    const { meta } = index;
    // An A/B test is a measurement run: quiet hours and the deadline do not apply to it.
    const choice = chooseLevels(options, (level) => policyFor(level, meta, options));
    const { windows } = choice;
    const deadline = ab || options.finishBy === undefined ? null : options.finishBy;
    const budget = ab || options.addAtMost === undefined ? null : options.addAtMost;
    // A speed change part-way up is what can show on the surface, so outer walls are kept as
    // sliced only when some layers are left as sliced; with no change part-way there is
    // nothing to protect. The A/B test changes level part-way on purpose, but it is a
    // measurement, and protected walls would blur what it measures.
    const protectPartial = options.protectSurface ?? (!ab && windows.length > 0);
    const protectWhole = options.protectSurface ?? false;

    if (!Number.isFinite(startAt)) throw new RangeError('startAt must be a time in epoch milliseconds.');
    if (!Number.isFinite(utcOffsetMinutes) || Math.abs(utcOffsetMinutes) > 18 * 60) {
      throw new RangeError('utcOffsetMinutes must be between -1080 and 1080.');
    }
    if (!(marginMinutes >= 0) || !Number.isFinite(marginMinutes)) throw new RangeError('marginMinutes must be 0 or more.');
    if (deadline !== null && !Number.isFinite(deadline)) throw new RangeError('finishBy must be a time in epoch milliseconds.');
    if (budget !== null && !(budget >= 0 && Number.isFinite(budget))) throw new RangeError('addAtMost must be 0 seconds or more.');
    if (budget !== null && deadline !== null) throw new RangeError('Use either finishBy or addAtMost, not both.');

    const warnings = this.check(options.force === true);

    // The simulations are nearly all of the run time, so progress counts them: the print as sliced,
    // whole at each level, and the finished file, with a loosened one after it for a finish time.
    const totalRuns = 1 + choice.policies.length + (deadline === null && budget === null ? 1 : 3);
    let runsDone = 0;
    const report = (fraction: number, stage: string): void => {
      options.onProgress?.(fraction < 0 ? 0 : fraction > 1 ? 1 : fraction, stage);
    };
    const run: RunSimulation = (engine, bytes, stage, hooks, givenIndex) => {
      const base = runsDone;
      const sim = engine.simulate(bytes, {
        ...(givenIndex ? { index: givenIndex } : {}),
        onMove: fanOut(hooks),
        onProgress: (f) => report((base + f) / Math.max(totalRuns, runsDone + 1), stage),
      });
      runsDone = base + 1;
      report(runsDone / totalRuns, stage);
      return sim;
    };

    report(0, 'Reading the file');
    const layerCount = index.layers.length;
    const sliced = this.sliced([protectPartial, protectWhole], run);
    const { before, lead } = sliced;

    const headerNotes: string[] = [];
    if (ab) {
      headerNotes.push('mode=ab_test');
    } else if (windows.length > 0) {
      const text = (options.quietHours ?? []).map((w) => `${w.start.trim()}-${w.end.trim()}${w.level ? `:${w.level}` : ''}${w.days ? `@${daysText(w.days)}` : ''}`).join(',');
      headerNotes.push(`mode=quiet_hours windows=${text} margin_min=${marginMinutes}`);
    } else {
      headerNotes.push('mode=whole_print');
    }
    // The start time is written only when the plan depends on it, so a whole-print run gives the same bytes every time.
    if (windows.length > 0 || deadline !== null) {
      headerNotes.push(`start=${stampText(startAt, utcOffsetMinutes)} utc_offset_min=${utcOffsetMinutes}`);
    }
    if (deadline !== null) headerNotes.push(`finish_by=${stampText(deadline, utcOffsetMinutes)}`);
    if (budget !== null) headerNotes.push(`add_at_most_min=${Number((budget / 60).toFixed(2))}`);
    const dark = options.lightOff === true;
    if (dark) headerNotes.push('light=off');
    const settings: PlanSettings = { abTest: ab, startAt, utcOffsetMinutes, marginMinutes };
    const untouched: Final = {
      rewrite: { output: original, edits: emptyEdits(), endQuiet: false, darkened: false },
      after: before,
      protect: options.protectSurface ?? false,
      dark,
      sorted: null,
      progress: null,
    };
    const slicedPlan: PrintPlan = { level: sliced.normal.map(() => AS_SLICED), seconds: sliced.normal, totalSeconds: before.total.time, policies: choice.policies, blocks: null };

    /** The finished file of a plan. A print at one level all the way has nothing part-way up to protect, and has been simulated already unless its limits were loosened. */
    const make = (plan: PrintPlan, loosened: boolean): Final => {
      if (!isQuiet(plan)) return untouched;
      const first = plan.level[0] as number;
      const uniform = first !== AS_SLICED && plan.level.every((level) => level === first);
      const making: Making = { protect: uniform ? protectWhole : protectPartial, headerNotes, dark };
      if (uniform && !loosened) return this.wholeFile(plan.policies[first] as QuietPolicy, making, run);
      const levels = plan.level.map((level) => (level === AS_SLICED ? null : (plan.policies[level] as QuietPolicy)));
      return this.build(levels, making, `Simulating the ${loosened ? 'loosened' : 'final'} file`, run);
    };

    let plan = slicedPlan;
    let final = untouched;
    let loosened = false;
    /** The levels asked for and the seconds the print takes with them, when that is too long. */
    let late: { names: string; seconds: number } | null = null;
    const namesIn = (levels: number[]): string => listText(choice.policies.filter((_, level) => levels.includes(level)).map(({ label }) => label));

    if (layerCount === 0) {
      warnings.push({
        code: 'no-layers',
        message: 'This file has no layer markers (;LAYER_CHANGE), so Hush cannot tell where it is safe to change speed. Nothing was changed.',
      });
    } else if (
      windows.length > 0 &&
      // Until the first quiet layer the clock runs on sliced times alone, so this dry walk
      // gives the same answer at every level.
      !isQuiet(planPrint(sliced, choice.policies.map(() => ({ quiet: sliced.normal, quietTail: sliced.tail })), choice, settings))
    ) {
      const finish = startAt + before.total.time * 1000;
      warnings.push({
        code: 'quiet-hours-not-reached',
        message: `The print runs from ${clockText(startAt, utcOffsetMinutes)} to ${clockText(finish, utcOffsetMinutes)} and never reaches the quiet hours, so nothing was changed.`,
      });
    } else if (choice.policies.every(isIdentityPolicy)) {
      warnings.push({ code: 'policy-changes-nothing', message: `The policy "${(choice.policies[0] as QuietPolicy).label}" has no caps, so nothing was changed.` });
    } else {
      const levels = choice.policies.map((policy) => this.levelTimes(policy, protectPartial, headerNotes, run));
      plan = planPrint(sliced, levels, choice, settings);
      final = make(plan, false);
      const limit = secondsAllowed(before.total.time, startAt, options);
      if (isQuiet(plan) && final.after.total.time > limit) {
        late = { names: namesIn(plan.level), seconds: final.after.total.time };
        const search = new DeadlineSearch(sliced, levels, choice, settings, late.seconds, limit, budget === null ? marginMinutes * 60 : 0);
        if (!search.possible) {
          const least = search.leastLate();
          loosened = least.policies.some((policy, i) => policy !== choice.policies[i]);
          if (loosened) final = make((plan = least), true);
        } else {
          loosened = true;
          // Should none of them make it, the print as sliced does.
          let best = { plan: slicedPlan, final: untouched, off: Infinity };
          for (let tries = 0; tries < MOST_TRIES; tries++) {
            const next = search.next();
            const made = make(next.plan, true);
            const seconds = made.after.total.time;
            const off = Math.abs(search.target - seconds);
            if (seconds <= limit && off < best.off) best = { plan: next.plan, final: made, off };
            // Near enough, unless what it gains is so little that a tighter try may be the difference to none.
            if (seconds <= limit && off <= nearEnough(seconds) && seconds - before.total.time > WORTH_LOOSENING) break;
            search.tell(next.position, seconds);
          }
          // Limits that cost next to nothing are next to the print as sliced: better say so.
          if (best.final.after.total.time - before.total.time > WORTH_LOOSENING) ({ plan, final } = best);
          else ({ plan, final } = { plan: slicedPlan, final: untouched });
        }
      }
    }

    const result = final.rewrite;
    const { policies } = plan;
    const policyAt = (layer: number): QuietPolicy | null => (plan.level[layer] === AS_SLICED ? null : (policies[plan.level[layer] as number] as QuietPolicy));
    const used = policies.filter((_, level) => plan.level.includes(level));
    const policy = used[0] ?? (policies[0] as QuietPolicy);
    const anyQuiet = used.length > 0;
    const endQuiet = anyQuiet && result.endQuiet;
    for (const { id } of used) {
      const level = QUIET_ORDER.find((known) => known === id);
      const warning = level && auxFanWarning(level, meta, options);
      if (warning) warnings.push(warning);
    }
    if (anyQuiet && result.darkened) {
      warnings.push({
        code: 'light-off',
        message: 'The chamber light goes off in the quiet layers. The camera then sees nothing: timelapse frames come out dark, and the printer cannot notice a failed print.',
      });
    }

    let output = result.output;
    let after = final.after;
    const edits = { ...result.edits };
    const afterSeconds = after === before ? sliced.normal : layerSeconds(after);
    if (anyQuiet && final.progress) {
      const total = after.total.time;
      const timed = retime(output, final.progress, total);
      if (timed.output !== output) {
        output = timed.output;
        edits.linesChanged += timed.linesChanged;
        // Values changed length, so byte offsets moved; line numbers did not.
        after = reindexed(after, deps.indexGcode(output));
      }
    }

    if (plan.blocks) {
      const quietBlocks = plan.blocks.filter((b) => b.level !== AS_SLICED).length;
      const enough = AB_ENOUGH_BLOCKS * choice.policies.length;
      if (quietBlocks === 0) {
        warnings.push({
          code: 'ab-test-too-short',
          message: 'This print is too short for an A/B test: it has no room for a quiet block after the first normal one. Nothing was changed.',
        });
      } else if (quietBlocks < enough / 2) {
        warnings.push({
          code: 'ab-test-few-blocks',
          message: `This print has room for only ${plan.blocks.length} blocks of the A/B test. The noise meter needs at least ${enough}, ${choice.policies.length > 1 ? 'four quiet ones at each level' : 'half of them quiet'}, to give an answer. Blocks can only switch between layers, so use a print with more layers.`,
        });
      }
    }
    if (anyQuiet && windows.length > 0 && lead > 0 && levelDuring(startAt, startAt + lead * 1000, windows, utcOffsetMinutes, marginMinutes) !== AS_SLICED) {
      const minutes = Math.max(1, Math.round(lead / 60));
      warnings.push({
        code: 'start-not-quiet',
        message: `The print starts inside the quiet hours, but its first ${minutesText(minutes)} run as sliced: the printer's start-up routine (heating, homing and its checks and calibration) is left exactly as it is. The quiet part begins with the first layer.`,
      });
    }
    if (used.some(({ travelSpeed, printSpeed }) => travelSpeed !== null || printSpeed !== null) && edits.feedRatesCapped === 0) {
      warnings.push({
        code: 'already-slower',
        message: `Every speed cap of ${listText(used.map(({ label }) => label))} is at or above the speeds this file already uses in the quiet layers, so no feed rate was changed.`,
      });
    }
    if (anyQuiet && edits.fanLinesCapped > 0) {
      const reliant = coolingReliant(index.meta.filamentTypes);
      if (reliant.length > 0) {
        warnings.push({
          code: 'fan-cap-risk',
          message: `Fans are limited in the quiet layers and this print uses ${listText(reliant)}, which relies on cooling. Check overhangs and small layers on the first print; a level without a fan cap avoids this.`,
        });
      }
    }

    const layers: LayerPlan[] = [];
    const switches: SwitchPoint[] = [];
    let quietSeconds = 0;
    const quietBefore: MotionStats[] = [];
    const quietAfter: MotionStats[] = [];
    const quietSlots: number[] = [];
    for (let i = 0; i < layerCount; i++) {
      const layer = after.layers[i] as Simulation['layers'][number];
      const seconds = afterSeconds[i] as number;
      const level = policyAt(i)?.id ?? 'normal';
      const slicedStats = (before.layers[i] as Simulation['layers'][number]).stats;
      layers.push({
        index: i,
        z: layer.z,
        level,
        startTime: layer.startTime,
        endTime: layer.startTime + seconds,
        hardStarts: layer.stats.hardStarts,
        sliced: { seconds: sliced.normal[i] as number, hardStarts: slicedStats.hardStarts },
      });
      if (level !== 'normal') {
        quietSeconds += seconds;
        quietBefore.push(slicedStats);
        quietAfter.push(layer.stats);
        quietSlots.push(i);
      }
      const previous = layers[i - 1];
      if (previous && previous.level !== level) {
        switches.push({
          layer: i,
          z: layer.z,
          atSeconds: layer.startTime,
          atClock: startAt + layer.startTime * 1000,
          from: previous.level,
          to: level,
        });
      }
    }
    if (endQuiet) {
      const last = layers[layerCount - 1] as LayerPlan;
      quietSeconds += Math.max(0, after.total.time - last.endTime);
      quietBefore.push(before.end);
      quietAfter.push(after.end);
      quietSlots.push(layerCount);
    }

    const pauses: PrintPause[] = before.pauses.map((layer) => {
      const { startTime, level } = layers[layer] as LayerPlan;
      return { layer, at: startTime, quiet: level !== 'normal' };
    });
    const paused = pauseNote(pauses, (seconds) => clockText(startAt + seconds * 1000, utcOffsetMinutes), windows.length > 0);
    if (paused !== null) warnings.push({ code: 'pauses', message: paused });

    const quietStretch: HushReport['quietStretch'] = quietBefore.length > 0 ? { before: deps.mergeStats(quietBefore), after: deps.mergeStats(quietAfter) } : null;
    const bands = joinBands(used.flatMap(({ avoidSpeeds }) => avoidSpeeds ?? []));
    const [inBefore, inAfter] = quietStretch ? [quietStretch.before, quietStretch.after].map((stats) => secondsWithin(bands, stats.secondsAtVelocity, before.bins.velocity)) : [];
    const avoided: HushReport['avoided'] = typeof inBefore === 'number' && typeof inAfter === 'number' ? { bands, before: inBefore, after: inAfter } : null;

    let quietControlled: HushReport['quietControlled'] = null;
    let aboveCaps: HushReport['aboveCaps'] = [];
    if (anyQuiet) {
      const controlled = (sorted: SortedMoves): MotionStats => deps.mergeStats(quietSlots.map((slot) => sorted.controlled[slot] as MotionStats));
      quietControlled = {
        before: controlled(this.beforeSorted.get(final.protect) as SortedMoves),
        after: final.sorted ? controlled(final.sorted) : deps.mergeStats([]),
      };
      aboveCaps = final.sorted ? movesAboveCaps(final.sorted, quietSlots) : [];
    }

    let abBlocks: AbBlock[] | null = null;
    if (ab) {
      abBlocks = (plan.blocks ?? []).map((b, i) => ({
        index: i,
        quiet: b.level !== AS_SLICED,
        level: (choice.policies[b.level] ?? { id: 'normal' }).id,
        firstLayer: b.firstLayer,
        lastLayer: b.lastLayer,
        start: (layers[b.firstLayer] as LayerPlan).startTime,
        end: (layers[b.lastLayer] as LayerPlan).endTime,
      }));
    }

    const summary = (sim: Simulation): PrintSummary => ({
      time: sim.total.time,
      finishAt: startAt + sim.total.time * 1000,
      stats: sim.total,
    });
    const beforeSummary = summary(before);
    const afterSummary = summary(after);

    let finishBy: FinishByOutcome | null = null;
    if (deadline !== null) {
      const finish = afterSummary.finishAt;
      const met = finish <= deadline;
      const at = clockText(finish, utcOffsetMinutes);
      const gap = againstDeadline(finish, deadline);
      let note: string;
      if (late) {
        const miss = `${late.names} would finish ${againstDeadline(startAt + late.seconds * 1000, deadline)} the finish-by time`;
        const now = `The print finishes at ${at}, ${gap} it.`;
        if (!anyQuiet) note = `${miss}, and there is no time for anything quieter than the print as sliced, so nothing was changed. ${now}`;
        else if (!loosened) note = `${miss}, and looser limits would not help.`;
        else note = `${miss}, so the limits are loosened ${met ? 'just enough' : 'to those of Evening'}: ${limitsText(policy)}. ${now}`;
      } else if (anyQuiet) {
        note = `${namesIn(plan.level)} finishes at ${at}, ${gap} the finish-by time.`;
      } else {
        note = `Nothing was changed. The print finishes at ${at}, ${gap} the finish-by time.`;
      }
      if (!met && beforeSummary.finishAt > deadline) {
        note += ` The print as sliced would already finish ${againstDeadline(beforeSummary.finishAt, deadline)} it.`;
      }
      finishBy = { requested: deadline, met, loosened: loosened && anyQuiet, note };
    }

    let budgetOutcome: BudgetOutcome | null = null;
    if (budget !== null) {
      const added = afterSummary.time - beforeSummary.time;
      const allowed = `the ${minutesText(roundMinutes(budget))} allowed`;
      let note = `The print takes ${minutesText(roundMinutes(added))} longer than as sliced, within ${allowed}.`;
      if (late) {
        const wanted = `${late.names} would take ${minutesText(roundMinutes(late.seconds - beforeSummary.time))} longer than as sliced`;
        note = anyQuiet
          ? `${wanted}, so the limits are loosened: ${limitsText(policy)}. ${note}`
          : `${wanted}, and ${allowed} leave no time for anything quieter than the print as sliced, so nothing was changed.`;
      }
      budgetOutcome = { requested: budget, loosened: loosened && anyQuiet, note };
    }

    const hushReport: HushReport = {
      policy,
      policies: used,
      before: beforeSummary,
      after: afterSummary,
      timeAddedSeconds: afterSummary.time - beforeSummary.time,
      timeAddedPercent: beforeSummary.time > 0 ? ((afterSummary.time - beforeSummary.time) / beforeSummary.time) * 100 : 0,
      quietSeconds,
      quietStretch,
      avoided,
      quietControlled,
      aboveCaps,
      endQuiet,
      protectSurface: anyQuiet ? final.protect : (options.protectSurface ?? false),
      limitAuxFan: options.limitAuxFan !== false,
      limitCoverFan: options.limitCoverFan !== false,
      lightOff: dark,
      layers,
      switches,
      pauses,
      toolChanges: { all: before.toolChanges.length, quiet: before.toolChanges.filter(({ layer }) => layers[layer]?.level !== 'normal').length },
      edits,
      finishBy,
      budget: budgetOutcome,
      warnings,
      startAt,
      utcOffsetMinutes,
      abBlocks,
    };
    report(1, 'Done');
    if (original.length > KEEP_OUTPUT_BYTES) for (const whole of this.wholes.values()) whole.output = null;
    return { output, report: hushReport, before, after };
  }
}
