/**
 * The whole job: read a sliced file, decide which layers are quiet, rewrite them and
 * report what it costs. The simulator is passed in so this can be tested without it.
 */
import { indexGcode, mergeStats, simulate } from '@u1-hush/sim';
import type { GcodeIndex, MotionStats, Simulation } from '@u1-hush/sim';
import { LEVELS, QUIET_ORDER, isIdentityPolicy, validatePolicy } from './levels.js';
import { isHushed } from './marker.js';
import { allLayers, emptyEdits, rewrite } from './rewrite.js';
import { parseWindows, planAbTest, planAllQuiet, planQuietHours } from './schedule.js';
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

/** A file Hush refuses to process. `code` is stable; `message` is a plain sentence for the user. */
export class HushError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'HushError';
    this.code = code;
  }
}

const DEFAULT_DEPS: HushDeps = { indexGcode, simulate, mergeStats };

export const DEFAULT_MARGIN_MINUTES = 10;
export const DEFAULT_AB_BLOCK_SECONDS = 90;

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
function builtIn(id: Exclude<keyof typeof LEVELS, 'normal'>, meta: GcodeIndex['meta']): Candidate {
  let policy = LEVELS[id];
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
function candidates(level: HushOptions['level'], meta: GcodeIndex['meta']): Candidate[] {
  if (typeof level !== 'string') {
    validatePolicy(level);
    return [{ policy: level, warnings: [] }];
  }
  const at = QUIET_ORDER.indexOf(level);
  if (at < 0) {
    throw new RangeError(`"${String(level)}" is not a quiet level. Use "evening", "night", "silent" or a policy object.`);
  }
  return QUIET_ORDER.slice(at).map((id) => builtIn(id, meta));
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

interface Evaluation {
  candidate: Candidate;
  plan: QuietPlan;
  blocks: Array<{ quiet: boolean; firstLayer: number; lastLayer: number }> | null;
  /** Null when the table already showed the level misses the deadline by a clear margin. */
  final: { rewrite: RewriteResult; after: Simulation } | null;
  /** Predicted finish, epoch milliseconds: from the final simulation when there is one. */
  finishAt: number;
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
  const protectSurface = options.protectSurface !== false;
  const ab = options.abTest ? { blockSeconds: options.abTest.blockSeconds ?? DEFAULT_AB_BLOCK_SECONDS } : null;
  // An A/B test is a measurement run: quiet hours and the deadline do not apply to it.
  const windows: WindowSpan[] = ab ? [] : parseWindows(options.quietHours ?? []);
  const deadline = ab || options.finishBy === undefined ? null : options.finishBy;

  if (!Number.isFinite(startAt)) throw new RangeError('startAt must be a time in epoch milliseconds.');
  if (!Number.isFinite(utcOffsetMinutes) || Math.abs(utcOffsetMinutes) > 18 * 60) {
    throw new RangeError('utcOffsetMinutes must be between -1080 and 1080.');
  }
  if (!(marginMinutes >= 0) || !Number.isFinite(marginMinutes)) throw new RangeError('marginMinutes must be 0 or more.');
  if (ab && !(ab.blockSeconds > 0 && Number.isFinite(ab.blockSeconds))) {
    throw new RangeError('abTest.blockSeconds must be more than 0.');
  }
  if (deadline !== null && !Number.isFinite(deadline)) throw new RangeError('finishBy must be a time in epoch milliseconds.');

  const original = isHushed(source) ? unhush(source) : source;
  const index = deps.indexGcode(original);
  const warnings: HushWarning[] = [];

  if (!index.meta.isU1) {
    const model = index.meta.printerModel ? `"${index.meta.printerModel}"` : 'an unnamed printer';
    if (!options.force) {
      throw new HushError(
        'not-u1',
        `This file was sliced for ${model}, not for a Snapmaker U1. Hush relies on the U1's firmware and would be guessing on another printer. Use the force option to process it anyway.`,
      );
    }
    warnings.push({
      code: 'not-u1',
      message: `This file was sliced for ${model}, not for a Snapmaker U1. It was processed because force is on; the commands Hush adds and the predicted times assume U1 firmware.`,
    });
  }

  const chain = candidates(options.level, index.meta);
  const search = deadline === null ? chain.slice(0, 1) : chain;

  // The simulations are nearly all of the run time, so progress counts them.
  const totalRuns = 1 + 2 * search.length;
  let runsDone = 0;
  const report = (fraction: number, stage: string): void => {
    options.onProgress?.(fraction < 0 ? 0 : fraction > 1 ? 1 : fraction, stage);
  };
  const run = (bytes: Uint8Array, stage: string, givenIndex?: GcodeIndex): Simulation => {
    const base = runsDone;
    const sim = deps.simulate(bytes, {
      ...(givenIndex ? { index: givenIndex } : {}),
      onProgress: (f) => report((base + f) / totalRuns, stage),
    });
    runsDone = base + 1;
    report(runsDone / totalRuns, stage);
    return sim;
  };

  report(0, 'Reading the file');
  const before = run(original, 'Simulating the print as sliced', index);
  const layerCount = index.layers.length;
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
    headerNotes.push(`mode=ab_test block_s=${ab.blockSeconds}`);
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
  const rewriteOptions = { protectSurface, headerNotes };

  const unchanged = (candidate: Candidate): Evaluation => ({
    candidate,
    plan: { quiet: normalSeconds.map(() => false), totalSeconds: before.total.time },
    blocks: null,
    final: { rewrite: { output: original, edits: emptyEdits() }, after: before },
    finishAt: startAt + before.total.time * 1000,
  });

  const evaluate = (candidate: Candidate, needFinal: boolean): Evaluation => {
    const { policy } = candidate;
    const label = policy.label;
    const whole = rewrite(original, index, allLayers(index, policy), rewriteOptions);
    const wholeSim = whole.output === original ? before : run(whole.output, `Simulating the whole print at ${label}`);
    if (wholeSim.layers.length !== layerCount) {
      throw new Error(`The rewritten file has ${wholeSim.layers.length} layers and the sliced file has ${layerCount}.`);
    }
    const times: LayerTimes = { lead, normal: normalSeconds, quiet: layerSeconds(wholeSim), tail };

    let plan: QuietPlan;
    let blocks: Evaluation['blocks'] = null;
    if (ab) {
      const abPlan = planAbTest(times, ab.blockSeconds);
      plan = abPlan;
      blocks = abPlan.blocks;
    } else if (windows.length === 0) {
      plan = planAllQuiet(times);
    } else {
      plan = planQuietHours(times, startAt, windows, utcOffsetMinutes, marginMinutes);
    }

    const estimate = startAt + plan.totalSeconds * 1000;
    if (plan.quiet.every(Boolean)) {
      // The whole-file run at this level is the final file, header included.
      return { candidate, plan, blocks, final: { rewrite: whole, after: wholeSim }, finishAt: startAt + wholeSim.total.time * 1000 };
    }
    if (!plan.quiet.some(Boolean)) return { ...unchanged(candidate), blocks };
    if (!needFinal && deadline !== null) {
      const slack = Math.max(CLEAR_MISS_SECONDS, plan.totalSeconds * CLEAR_MISS_FRACTION) * 1000;
      if (estimate > deadline + slack) return { candidate, plan, blocks, final: null, finishAt: estimate };
    }
    const levels = plan.quiet.map((q) => (q ? policy : null));
    const mixed = rewrite(original, index, levels, rewriteOptions);
    const after = run(mixed.output, `Simulating the final file at ${label}`);
    if (after.layers.length !== layerCount) {
      throw new Error(`The rewritten file has ${after.layers.length} layers and the sliced file has ${layerCount}.`);
    }
    return { candidate, plan, blocks, final: { rewrite: mixed, after }, finishAt: startAt + after.total.time * 1000 };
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

  const { rewrite: result, after } = chosen.final;
  const policy = chosen.candidate.policy;
  const quietFlags = chosen.plan.quiet;
  const anyQuiet = quietFlags.some(Boolean);
  if (anyQuiet) warnings.push(...chosen.candidate.warnings);

  if (ab && chosen.blocks && !chosen.blocks.some((b) => b.quiet)) {
    warnings.push({
      code: 'ab-test-too-short',
      message: `This print is too short for an A/B test with blocks of ${ab.blockSeconds} seconds: it has no room for a quiet block after the first normal one. Nothing was changed.`,
    });
  }
  if (anyQuiet && (policy.travelSpeed !== null || policy.printSpeed !== null) && result.edits.feedRatesCapped === 0) {
    warnings.push({
      code: 'already-slower',
      message: `Every speed cap of ${policy.label} is at or above the speeds this file already uses in the quiet layers, so no feed rate was changed.`,
    });
  }
  if (anyQuiet && result.edits.fanLinesCapped > 0) {
    const reliant = coolingReliant(index.meta.filamentTypes);
    if (reliant.length > 0) {
      warnings.push({
        code: 'fan-cap-risk',
        message: `Fans are limited in the quiet layers and this print uses ${listText(reliant)}, which relies on cooling. Check overhangs and small layers on the first print; a level without a fan cap avoids this.`,
      });
    }
  }

  const afterSeconds = after === before ? normalSeconds : layerSeconds(after);
  const layers: LayerPlan[] = [];
  const switches: SwitchPoint[] = [];
  let quietSeconds = 0;
  const quietBefore: MotionStats[] = [];
  const quietAfter: MotionStats[] = [];
  for (let i = 0; i < layerCount; i++) {
    const layer = after.layers[i] as Simulation['layers'][number];
    const seconds = afterSeconds[i] as number;
    const level = quietFlags[i] ? policy.id : 'normal';
    layers.push({ index: i, z: layer.z, level, startTime: layer.startTime, endTime: layer.startTime + seconds });
    if (quietFlags[i]) {
      quietSeconds += seconds;
      quietBefore.push((before.layers[i] as Simulation['layers'][number]).stats);
      quietAfter.push(layer.stats);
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
    layers,
    switches,
    edits: result.edits,
    finishBy,
    warnings,
    startAt,
    utcOffsetMinutes,
    abBlocks,
  };
  report(1, 'Done');
  return { output: result.output, report: hushReport, before, after };
}
