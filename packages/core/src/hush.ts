/**
 * The whole job: read a sliced file, decide which layers are quiet, rewrite them and
 * report what it costs. The simulator is passed in so this can be tested without it.
 */
import { indexGcode, mergeStats, simulate } from '@u1-hush/sim';
import type { GcodeIndex, MotionStats, PlannedMove, Simulation } from '@u1-hush/sim';
import { HushError } from './errors.js';
import { MoveSorter, aboveCaps as movesAboveCaps } from './exposure.js';
import type { SortedMoves } from './exposure.js';
import { LEVELS, QUIET_ORDER, isIdentityPolicy, validatePolicy } from './levels.js';
import { isHushed } from './marker.js';
import { ProgressClock, retime } from './retime.js';
import { allLayers, emptyEdits, rewrite } from './rewrite.js';
import { parseWindows, planAbTest, planAllQuiet, planQuietHours, touchesQuiet } from './schedule.js';
import type { LayerTimes, QuietPlan, WindowSpan } from './schedule.js';
import type {
  AbBlock,
  FinishByOutcome,
  HushDeps,
  HushOptions,
  HushReport,
  HushResult,
  HushWarning,
  LayerPlan,
  PrintSummary,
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

/**
 * A candidate the finish-by search skips the final simulation for must miss the deadline
 * by more than this. The estimate comes from whole-file runs at each level; it differs
 * from the final file only at the few layer boundaries where the level changes.
 */
const CLEAR_MISS_SECONDS = 60;
const CLEAR_MISS_FRACTION = 0.01;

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

interface Candidate {
  policy: QuietPolicy;
  warnings: HushWarning[];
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
 * The built-in Silent level switches the auxiliary fan off "if the filament allows".
 * A custom policy is the user's own decision and is applied as given.
 */
function builtIn(id: Exclude<keyof typeof LEVELS, 'normal'>, meta: GcodeIndex['meta'], fans: FanOptions): Candidate {
  let policy = withFans(LEVELS[id], fans);
  const warnings: HushWarning[] = [];
  if (policy.auxFanMax !== null && policy.auxFanMax < CAUTIOUS_AUX_FAN) {
    const reliant = coolingReliant(meta.filamentTypes);
    const percent = Math.round(CAUTIOUS_AUX_FAN * 100);
    if (reliant.length > 0) {
      policy = { ...policy, auxFanMax: CAUTIOUS_AUX_FAN };
      warnings.push({
        code: 'aux-fan-kept',
        message: `${listText(reliant)} relies on the auxiliary fan for cooling, so ${policy.label} limits that fan to ${percent} % instead of switching it off.`,
      });
    } else if (meta.filamentTypes.length === 0) {
      policy = { ...policy, auxFanMax: CAUTIOUS_AUX_FAN };
      warnings.push({
        code: 'aux-fan-kept',
        message: `The file does not say which filament it uses, so ${policy.label} limits the auxiliary fan to ${percent} % instead of switching it off.`,
      });
    }
  }
  return { policy, warnings };
}

/** Levels the finish-by search may use, the requested one first, then each louder one up to Evening. */
function candidates(level: HushOptions['level'], meta: GcodeIndex['meta'], fans: FanOptions): Candidate[] {
  if (typeof level !== 'string') {
    validatePolicy(level);
    return [{ policy: withFans(level, fans), warnings: [] }];
  }
  const at = QUIET_ORDER.indexOf(level);
  if (at < 0) {
    throw new RangeError(`"${String(level)}" is not a quiet level. Use "evening", "night", "silent" or a policy object.`);
  }
  return QUIET_ORDER.slice(at).map((id) => builtIn(id, meta, fans));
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

/** A rewritten file and what its simulation saw. */
interface Final {
  rewrite: RewriteResult;
  after: Simulation;
  /** Outer walls protected in this file. */
  protect: boolean;
  /** Null for the file as sliced. */
  sorted: SortedMoves | null;
  /** When each `M73` line is reached, in seconds from print start. Null for the file as sliced. */
  progress: number[] | null;
}

/** The print as sliced: one simulation that every set of options shares. */
interface Sliced {
  before: Simulation;
  normalSeconds: number[];
  lead: number;
  tail: number;
}

/**
 * The whole print at one level: plain data, so a session on another thread can work it out.
 * Everything but the bytes is kept; `output` only for a file of ordinary size.
 */
export interface WholeRun {
  final: Omit<Final, 'rewrite'> & { edits: RewriteResult['edits']; endQuiet: boolean };
  quietSeconds: number[];
  headerNotes: string[];
  output: Uint8Array | null;
}

/** Above this size the rewritten copies of a file are made again when needed, not kept: six of them can exist. */
const KEEP_OUTPUT_BYTES = 16 * 1024 * 1024;

function wholeKey(policy: QuietPolicy, protect: boolean): string {
  return JSON.stringify([protect, policy]);
}

/** The same run, had the header at the top of the file been `added` lines longer. */
function shiftLines(sim: Simulation, added: number): Simulation {
  if (added === 0) return sim;
  return {
    ...sim,
    toolChanges: sim.toolChanges.map((change) => ({ ...change, line: change.line + added })),
    warnings: sim.warnings.map((warning) => (warning.line === undefined ? warning : { ...warning, line: warning.line + added })),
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

interface Evaluation {
  candidate: Candidate;
  plan: QuietPlan;
  blocks: Array<{ quiet: boolean; firstLayer: number; lastLayer: number }> | null;
  /** Null when the table already showed the level misses the deadline by a clear margin. */
  final: Final | null;
  /** Predicted finish, epoch milliseconds: from the final simulation when there is one. */
  finishAt: number;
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
    if (meta.isU1) return [];
    const model = meta.printerModel ? `"${meta.printerModel}"` : 'an unnamed printer';
    if (!force) {
      throw new HushError(
        'not-u1',
        `This file was sliced for ${model}, not for a Snapmaker U1. Hush relies on the U1's firmware and would be guessing on another printer.`,
      );
    }
    return [
      {
        code: 'not-u1',
        message: `This file was sliced for ${model}, not for a Snapmaker U1. It was processed anyway; the commands Hush adds and the predicted times assume U1 firmware.`,
      },
    ];
  }

  /** Predicted seconds of every layer as sliced. Also counts what every later question needs, so none of them simulates the sliced print again. */
  slicedTimes(onProgress?: Progress): Pick<LayerTimes, 'lead' | 'normal' | 'tail'> {
    const { lead, normalSeconds, tail } = this.sliced([false, true], reporting(onProgress));
    return { lead, normal: normalSeconds, tail };
  }

  /** Predicted seconds of every layer with the whole print at `level`. With `slicedTimes`, this is all a plan is made from. */
  quietTimes(level: HushOptions['level'], options: WholeOptions = {}, onProgress?: Progress): Required<Pick<LayerTimes, 'quiet' | 'quietTail'>> {
    const policy = this.policyOf(level, options);
    if (this.changesNothing(policy)) {
      const { normalSeconds, tail } = this.sliced([false, true], simulateQuietly);
      return { quiet: normalSeconds, quietTail: tail };
    }
    const whole = this.whole(policy, options.protectSurface ?? false, WHOLE_PRINT_NOTES, reporting(onProgress));
    return { quiet: whole.quietSeconds, quietTail: tailSeconds(whole.final.after) };
  }

  /**
   * Work out the whole print at `level` for a session of the same file on another thread, which
   * takes it with `learn`. This session forgets it, so its bytes can be moved there and not copied.
   * The print as sliced is not simulated for it. Null when `level` changes nothing.
   */
  handOver(level: HushOptions['level'], options: WholeOptions = {}, onProgress?: Progress): WholeRun | null {
    const policy = this.policyOf(level, options);
    if (this.changesNothing(policy)) return null;
    const protect = options.protectSurface ?? false;
    const run = this.whole(policy, protect, WHOLE_PRINT_NOTES, reporting(onProgress));
    this.wholes.delete(wholeKey(policy, protect));
    return run;
  }

  /** Take what `handOver` gave for the same arguments. */
  learn(level: HushOptions['level'], options: WholeOptions, run: WholeRun): void {
    if (this.original.length > KEEP_OUTPUT_BYTES) run.output = null;
    this.wholes.set(wholeKey(this.policyOf(level, options), options.protectSurface ?? false), run);
  }

  private changesNothing(policy: QuietPolicy): boolean {
    return isIdentityPolicy(policy) || this.index.layers.length === 0;
  }

  private policyOf(level: HushOptions['level'], options: WholeOptions): QuietPolicy {
    return (candidates(level, this.index.meta, options)[0] as Candidate).policy;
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
      normalSeconds: layerSeconds(before),
      lead: layerCount > 0 ? (before.layers[0] as Simulation['layers'][number]).startTime : before.total.time,
      tail: tailSeconds(before),
    };
    return this.slicedRun;
  }

  /** Rewrite with `levels` and simulate the result. */
  private build(policy: QuietPolicy, levels: ReadonlyArray<QuietPolicy | null>, protect: boolean, headerNotes: string[], stage: string, run: RunSimulation): Final {
    const layerCount = this.index.layers.length;
    const result = rewrite(this.original, this.index, levels, { protectSurface: protect, headerNotes });
    if (result.output === this.original) {
      const { before } = this.slicedRun as Sliced;
      return { rewrite: result, after: before, protect, sorted: null, progress: null };
    }
    const sorter = new MoveSorter(layerCount, protect, policy);
    const clock = new ProgressClock(result.output);
    const after = run(this.deps, result.output, stage, [sorter.onMove, clock.onMove]);
    if (after.layers.length !== layerCount) {
      throw new Error(`The rewritten file has ${after.layers.length} layers and the sliced file has ${layerCount}.`);
    }
    return { rewrite: result, after, protect, sorted: sorter.finish(), progress: clock.times(after.total.time) };
  }

  private whole(policy: QuietPolicy, protect: boolean, headerNotes: string[], run: RunSimulation): WholeRun {
    const key = wholeKey(policy, protect);
    const known = this.wholes.get(key);
    if (known) return known;
    const { rewrite: made, ...final } = this.build(policy, allLayers(this.index, policy), protect, headerNotes, `Simulating the whole print at ${policy.label}`, run);
    const whole: WholeRun = {
      final: { ...final, edits: made.edits, endQuiet: made.endQuiet },
      quietSeconds: layerSeconds(final.after),
      headerNotes,
      output: made.output,
    };
    this.wholes.set(key, whole);
    return whole;
  }

  /** The whole print at a level as a finished file. The header may say something else than when it was simulated; the moves are the same. */
  private wholeFile(policy: QuietPolicy, protect: boolean, headerNotes: string[], run: RunSimulation): Final {
    const whole = this.whole(policy, protect, headerNotes, run);
    const { edits, endQuiet, ...final } = whole.final;
    if (final.progress === null) return { ...final, rewrite: { output: this.original, edits, endQuiet } };
    const same = whole.headerNotes.length === headerNotes.length && whole.headerNotes.every((note, i) => note === headerNotes[i]);
    if (same && whole.output) return { ...final, rewrite: { output: whole.output, edits, endQuiet } };
    const made = rewrite(this.original, this.index, allLayers(this.index, policy), { protectSurface: protect, headerNotes });
    return { ...final, after: reindexed(shiftLines(final.after, headerNotes.length - whole.headerNotes.length), this.deps.indexGcode(made.output)), rewrite: made };
  }

  run(options: HushOptions): HushResult {
    const startAt = options.startAt ?? Date.now();
    const utcOffsetMinutes = options.utcOffsetMinutes ?? -new Date(startAt).getTimezoneOffset();
    const marginMinutes = options.marginMinutes ?? DEFAULT_MARGIN_MINUTES;
    const ab = options.abTest === true;
    // An A/B test is a measurement run: quiet hours and the deadline do not apply to it.
    const windows: WindowSpan[] = ab ? [] : parseWindows(options.quietHours ?? []);
    const deadline = ab || options.finishBy === undefined ? null : options.finishBy;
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

    const { original, index, deps } = this;
    const warnings = this.check(options.force === true);

    const chain = candidates(options.level, index.meta, options);
    const search = deadline === null ? chain.slice(0, 1) : chain;

    // The simulations are nearly all of the run time, so progress counts them.
    const totalRuns = 1 + 2 * search.length;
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
    const { before, normalSeconds, lead, tail } = this.sliced([protectPartial, protectWhole], run);

    const headerNotes: string[] = [];
    if (ab) {
      headerNotes.push('mode=ab_test');
    } else if (windows.length > 0) {
      const text = (options.quietHours ?? []).map((w) => `${w.start.trim()}-${w.end.trim()}`).join(',');
      headerNotes.push(`mode=quiet_hours windows=${text} margin_min=${marginMinutes}`);
    } else {
      headerNotes.push('mode=whole_print');
    }
    // The start time is written only when the plan depends on it, so a whole-print run gives the same bytes every time.
    if (windows.length > 0 || deadline !== null) {
      headerNotes.push(`start=${stampText(startAt, utcOffsetMinutes)} utc_offset_min=${utcOffsetMinutes}`);
    }
    if (deadline !== null) headerNotes.push(`finish_by=${stampText(deadline, utcOffsetMinutes)}`);
    const unchanged = (candidate: Candidate): Evaluation => ({
      candidate,
      plan: { quiet: normalSeconds.map(() => false), totalSeconds: before.total.time },
      blocks: null,
      final: {
        rewrite: { output: original, edits: emptyEdits(), endQuiet: false },
        after: before,
        protect: options.protectSurface ?? false,
        sorted: null,
        progress: null,
      },
      finishAt: startAt + before.total.time * 1000,
    });

    const evaluate = (candidate: Candidate, needFinal: boolean): Evaluation => {
      const { policy } = candidate;
      const times: LayerTimes = { lead, normal: normalSeconds, quiet: this.whole(policy, protectPartial, headerNotes, run).quietSeconds, tail };

      let plan: QuietPlan;
      let blocks: Evaluation['blocks'] = null;
      if (ab) {
        const abPlan = planAbTest(times);
        plan = abPlan;
        blocks = abPlan.blocks;
      } else if (windows.length === 0) {
        plan = planAllQuiet(times);
      } else {
        plan = planQuietHours(times, startAt, windows, utcOffsetMinutes, marginMinutes);
      }

      const estimate = startAt + plan.totalSeconds * 1000;
      if (plan.quiet.every(Boolean)) {
        // The whole-file run at this level is the final file, header included, unless a
        // print that turned out quiet all the way through leaves outer walls unprotected.
        const final = this.wholeFile(policy, protectWhole, headerNotes, run);
        return { candidate, plan, blocks, final, finishAt: startAt + final.after.total.time * 1000 };
      }
      if (!plan.quiet.some(Boolean)) return { ...unchanged(candidate), blocks };
      if (!needFinal && deadline !== null) {
        const slack = Math.max(CLEAR_MISS_SECONDS, plan.totalSeconds * CLEAR_MISS_FRACTION) * 1000;
        if (estimate > deadline + slack) return { candidate, plan, blocks, final: null, finishAt: estimate };
      }
      const levels = plan.quiet.map((q) => (q ? policy : null));
      const final = this.build(policy, levels, protectPartial, headerNotes, `Simulating the final file at ${policy.label}`, run);
      return { candidate, plan, blocks, final, finishAt: startAt + final.after.total.time * 1000 };
    };

    const first = search[0] as Candidate;
    let chosen: Evaluation;
    const tried: Evaluation[] = [];
    let nothingToDo = false;

    if (layerCount === 0) {
      warnings.push({
        code: 'no-layers',
        message: 'This file has no layer markers (;LAYER_CHANGE), so Hush cannot tell where it is safe to change speed. Nothing was changed.',
      });
      chosen = unchanged(first);
      nothingToDo = true;
    } else if (
      windows.length > 0 &&
      // Until the first quiet layer the clock runs on sliced times alone, so this dry walk
      // gives the same answer at every level.
      !planQuietHours({ lead, normal: normalSeconds, quiet: normalSeconds, tail }, startAt, windows, utcOffsetMinutes, marginMinutes).quiet.some(Boolean)
    ) {
      const finish = startAt + before.total.time * 1000;
      warnings.push({
        code: 'quiet-hours-not-reached',
        message: `The print runs from ${clockText(startAt, utcOffsetMinutes)} to ${clockText(finish, utcOffsetMinutes)} and never reaches the quiet hours, so nothing was changed.`,
      });
      chosen = unchanged(first);
      nothingToDo = true;
    } else if (isIdentityPolicy(first.policy)) {
      warnings.push({ code: 'policy-changes-nothing', message: `The policy "${first.policy.label}" has no caps, so nothing was changed.` });
      chosen = unchanged(first);
      nothingToDo = true;
    } else {
      chosen = evaluate(first, deadline === null || search.length === 1);
      tried.push(chosen);
      for (let i = 1; i < search.length && deadline !== null && chosen.finishAt > deadline; i++) {
        chosen = evaluate(search[i] as Candidate, i === search.length - 1);
        tried.push(chosen);
      }
    }
    if (!chosen.final) throw new Error('The finish-by search ended without a final file.');

    const final = chosen.final;
    const result = final.rewrite;
    const policy = chosen.candidate.policy;
    const quietFlags = chosen.plan.quiet;
    const anyQuiet = quietFlags.some(Boolean);
    const endQuiet = anyQuiet && result.endQuiet;
    if (anyQuiet) warnings.push(...chosen.candidate.warnings);

    let output = result.output;
    let after = final.after;
    const edits = { ...result.edits };
    const afterSeconds = after === before ? normalSeconds : layerSeconds(after);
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

    if (ab && chosen.blocks) {
      const quietBlocks = chosen.blocks.filter((b) => b.quiet).length;
      if (quietBlocks === 0) {
        warnings.push({
          code: 'ab-test-too-short',
          message: 'This print is too short for an A/B test: it has no room for a quiet block after the first normal one. Nothing was changed.',
        });
      } else if (chosen.blocks.length < AB_ENOUGH_BLOCKS) {
        warnings.push({
          code: 'ab-test-few-blocks',
          message: `This print has room for only ${chosen.blocks.length} blocks of the A/B test. The noise meter needs at least ${AB_ENOUGH_BLOCKS}, half of them quiet, to give an answer. Blocks can only switch between layers, so use a print with more layers.`,
        });
      }
    }
    if (anyQuiet && windows.length > 0 && lead > 0 && touchesQuiet(startAt, startAt + lead * 1000, windows, utcOffsetMinutes, marginMinutes)) {
      const minutes = Math.max(1, Math.round(lead / 60));
      warnings.push({
        code: 'start-not-quiet',
        message: `The print starts inside the quiet hours, but its first ${minutesText(minutes)} run as sliced: the printer's start-up routine (heating, homing and its checks and calibration) is left exactly as it is. The quiet part begins with the first layer.`,
      });
    }
    if (anyQuiet && (policy.travelSpeed !== null || policy.printSpeed !== null) && edits.feedRatesCapped === 0) {
      warnings.push({
        code: 'already-slower',
        message: `Every speed cap of ${policy.label} is at or above the speeds this file already uses in the quiet layers, so no feed rate was changed.`,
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
      const level = quietFlags[i] ? policy.id : 'normal';
      layers.push({ index: i, z: layer.z, level, startTime: layer.startTime, endTime: layer.startTime + seconds });
      if (quietFlags[i]) {
        quietSeconds += seconds;
        quietBefore.push((before.layers[i] as Simulation['layers'][number]).stats);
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
      abBlocks = (chosen.blocks ?? []).map((b, i) => ({
        index: i,
        quiet: b.quiet,
        level: b.quiet ? policy.id : 'normal',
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
      if (nothingToDo || !anyQuiet) {
        note = `Nothing was changed. The print finishes at ${at}, ${gap} the finish-by time.`;
      } else if (met && tried.length === 1) {
        note = `${policy.label} finishes at ${at}, ${gap} the finish-by time.`;
      } else if (met) {
        const late = tried.slice(0, -1).map((t, i) => {
          const by = againstDeadline(t.finishAt, deadline);
          return i === 0 ? `${t.candidate.policy.label} would finish ${by} the finish-by time` : `${t.candidate.policy.label} ${by} it`;
        });
        note = `${listText(late)}, so the quiet layers use ${policy.label}, which finishes at ${at}, ${gap} it.`;
      } else if (search.length === 1 && typeof options.level !== 'string') {
        note = `${policy.label} finishes at ${at}, ${gap} the finish-by time. Hush does not try other levels for a custom policy.`;
      } else {
        note = `No quiet level finishes in time. ${policy.label}, the fastest, was used and finishes at ${at}, ${gap} the finish-by time.`;
      }
      if (!met && beforeSummary.finishAt > deadline) {
        note += ` The print as sliced would already finish ${againstDeadline(beforeSummary.finishAt, deadline)} it.`;
      }
      finishBy = { requested: deadline, met, levelUsed: anyQuiet ? policy.id : 'normal', note };
    }

    const hushReport: HushReport = {
      policy,
      before: beforeSummary,
      after: afterSummary,
      timeAddedSeconds: afterSummary.time - beforeSummary.time,
      timeAddedPercent: beforeSummary.time > 0 ? ((afterSummary.time - beforeSummary.time) / beforeSummary.time) * 100 : 0,
      quietSeconds,
      quietStretch: quietBefore.length > 0 ? { before: deps.mergeStats(quietBefore), after: deps.mergeStats(quietAfter) } : null,
      quietControlled,
      aboveCaps,
      endQuiet,
      protectSurface: anyQuiet ? final.protect : (options.protectSurface ?? false),
      limitAuxFan: options.limitAuxFan !== false,
      limitCoverFan: options.limitCoverFan !== false,
      layers,
      switches,
      edits,
      finishBy,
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
