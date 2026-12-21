/**
 * The whole job: read a sliced file, decide which layers are quiet, rewrite them and
 * report what it costs. The simulator is passed in so this can be tested without it.
 */
import { indexGcode, mergeStats, simulate } from '@u1-hush/sim';
import type { GcodeIndex, MotionStats, PlannedMove, Simulation } from '@u1-hush/sim';
import { HushError } from './errors.js';
import { MoveSorter } from './exposure.js';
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

/**
 * The built-in Silent level switches the auxiliary fan off "if the filament allows".
 * A custom policy is the user's own decision and is applied as given.
 */
function builtIn(id: Exclude<keyof typeof LEVELS, 'normal'>, meta: GcodeIndex['meta'], limitAuxFan: boolean): Candidate {
  let policy = LEVELS[id];
  const warnings: HushWarning[] = [];
  if (!limitAuxFan) return { policy: { ...policy, auxFanMax: null }, warnings };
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
function candidates(level: HushOptions['level'], meta: GcodeIndex['meta'], limitAuxFan: boolean): Candidate[] {
  if (typeof level !== 'string') {
    validatePolicy(level);
    return [{ policy: limitAuxFan ? level : { ...level, auxFanMax: null }, warnings: [] }];
  }
  const at = QUIET_ORDER.indexOf(level);
  if (at < 0) {
    throw new RangeError(`"${String(level)}" is not a quiet level. Use "evening", "night", "silent" or a policy object.`);
  }
  return QUIET_ORDER.slice(at).map((id) => builtIn(id, meta, limitAuxFan));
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
  sorter: MoveSorter | null;
  clock: ProgressClock | null;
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

/** Calls each of `hooks` with every move. */
function fanOut(hooks: Array<(move: PlannedMove) => void>): (move: PlannedMove) => void {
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
  const startAt = options.startAt ?? Date.now();
  const utcOffsetMinutes = options.utcOffsetMinutes ?? -new Date(startAt).getTimezoneOffset();
  const marginMinutes = options.marginMinutes ?? DEFAULT_MARGIN_MINUTES;
  const ab = options.abTest === true;
  const limitAuxFan = options.limitAuxFan !== false;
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

  const original = isHushed(source) ? unhush(source) : source;
  const index = deps.indexGcode(original);
  const warnings: HushWarning[] = [];

  // A file with no printer settings and no layers is not a slicer's output at all; calling it
  // "sliced for an unnamed printer" would send the owner to the wrong fix.
  if (index.layers.length === 0 && index.meta.printerModel === null && !index.meta.isU1) {
    throw new HushError(
      'not-sliced',
      'This does not look like a sliced print: it has no printer settings and no layers. Export the plate from your slicer as G-code and try again.',
    );
  }

  if (!index.meta.isU1) {
    const model = index.meta.printerModel ? `"${index.meta.printerModel}"` : 'an unnamed printer';
    if (!options.force) {
      throw new HushError(
        'not-u1',
        `This file was sliced for ${model}, not for a Snapmaker U1. Hush relies on the U1's firmware and would be guessing on another printer.`,
      );
    }
    warnings.push({
      code: 'not-u1',
      message: `This file was sliced for ${model}, not for a Snapmaker U1. It was processed anyway; the commands Hush adds and the predicted times assume U1 firmware.`,
    });
  }

  const chain = candidates(options.level, index.meta, limitAuxFan);
  const search = deadline === null ? chain.slice(0, 1) : chain;

  // The simulations are nearly all of the run time, so progress counts them.
  const totalRuns = 1 + 2 * search.length;
  let runsDone = 0;
  const report = (fraction: number, stage: string): void => {
    options.onProgress?.(fraction < 0 ? 0 : fraction > 1 ? 1 : fraction, stage);
  };
  const run = (bytes: Uint8Array, stage: string, hooks: Array<(move: PlannedMove) => void>, givenIndex?: GcodeIndex): Simulation => {
    const base = runsDone;
    const sim = deps.simulate(bytes, {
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
  // The moves Hush controls, counted in the print as sliced, for each way of protecting outer walls a final file may use.
  const beforeSorters = new Map<boolean, MoveSorter>();
  for (const protect of [protectPartial, protectWhole]) {
    if (!beforeSorters.has(protect)) beforeSorters.set(protect, new MoveSorter(layerCount, protect, null));
  }
  const before = run(
    original,
    'Simulating the print as sliced',
    [...beforeSorters.values()].map((sorter) => sorter.onMove),
    index,
  );
  if (before.layers.length !== layerCount) {
    throw new Error(`The simulator returned ${before.layers.length} layers for a file with ${layerCount}.`);
  }
  const normalSeconds = layerSeconds(before);
  const lead = layerCount > 0 ? (before.layers[0] as Simulation['layers'][number]).startTime : before.total.time;
  let tail = 0;
  if (layerCount > 0) {
    const last = before.layers[layerCount - 1] as Simulation['layers'][number];
    tail = before.total.time - (last.startTime + last.stats.time);
  }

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
      sorter: null,
      clock: null,
    },
    finishAt: startAt + before.total.time * 1000,
  });

  /** Rewrite with `levels` and simulate the result. */
  const build = (policy: QuietPolicy, levels: ReadonlyArray<QuietPolicy | null>, protect: boolean, stage: string): Final => {
    const result = rewrite(original, index, levels, { protectSurface: protect, headerNotes });
    if (result.output === original) return { rewrite: result, after: before, protect, sorter: null, clock: null };
    const sorter = new MoveSorter(layerCount, protect, policy);
    const clock = new ProgressClock(result.output);
    const after = run(result.output, stage, [sorter.onMove, clock.onMove]);
    if (after.layers.length !== layerCount) {
      throw new Error(`The rewritten file has ${after.layers.length} layers and the sliced file has ${layerCount}.`);
    }
    return { rewrite: result, after, protect, sorter, clock };
  };

  const evaluate = (candidate: Candidate, needFinal: boolean): Evaluation => {
    const { policy } = candidate;
    const label = policy.label;
    const whole = build(policy, allLayers(index, policy), protectPartial, `Simulating the whole print at ${label}`);
    const times: LayerTimes = { lead, normal: normalSeconds, quiet: layerSeconds(whole.after), tail };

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
      const final = protectWhole === protectPartial ? whole : build(policy, allLayers(index, policy), protectWhole, `Simulating the whole print at ${label}`);
      return { candidate, plan, blocks, final, finishAt: startAt + final.after.total.time * 1000 };
    }
    if (!plan.quiet.some(Boolean)) return { ...unchanged(candidate), blocks };
    if (!needFinal && deadline !== null) {
      const slack = Math.max(CLEAR_MISS_SECONDS, plan.totalSeconds * CLEAR_MISS_FRACTION) * 1000;
      if (estimate > deadline + slack) return { candidate, plan, blocks, final: null, finishAt: estimate };
    }
    const levels = plan.quiet.map((q) => (q ? policy : null));
    const final = build(policy, levels, protectPartial, `Simulating the final file at ${label}`);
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
  if (anyQuiet && final.clock) {
    const total = after.total.time;
    const timed = retime(output, final.clock, final.clock.times(total), total);
    if (timed.output !== output) {
      output = timed.output;
      edits.linesChanged += timed.linesChanged;
      // Values changed length, so byte offsets moved; line numbers did not.
      const index2 = deps.indexGcode(output);
      after = {
        ...after,
        index: index2,
        layers: after.layers.map((layer, i) => {
          const span = index2.layers[i];
          return span ? { ...layer, byteStart: span.byteStart, byteEnd: span.byteEnd } : layer;
        }),
      };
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
    const beforeSorter = beforeSorters.get(final.protect) as MoveSorter;
    quietControlled = {
      before: deps.mergeStats(beforeSorter.controlledStats(quietSlots)),
      after: deps.mergeStats(final.sorter ? final.sorter.controlledStats(quietSlots) : []),
    };
    aboveCaps = final.sorter ? final.sorter.aboveCaps(quietSlots) : [];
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
    limitAuxFan,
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
  return { output, report: hushReport, before, after };
}
