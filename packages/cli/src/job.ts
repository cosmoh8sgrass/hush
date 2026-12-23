import { encodePlan } from '@u1-hush/acoustics';
import { hush, HushError, joltSources, LONGEST_WAIT, planTimeline, presetsFor, savePrintFile, sliceAdvice, withWait } from '@u1-hush/core';
import type { HushOptions, HushResult, OwnPresets, Plate, PrintFile, QuietLevelId, QuietWindow } from '@u1-hush/core';
import type { ParsedArgs } from './args.js';
import { RefusedError, UsageError } from './errors.js';
import { choosePlates } from './files.js';
import type { Opened } from './files.js';
import { LEVEL_IDS, OWN_OPTIONS, levelFrom } from './limits.js';
import { progressLine } from './progress.js';
import type { PlateReport } from './report.js';
import { fillIn, readSettings } from './settings.js';
import type { FromSettings } from './settings.js';
import { readSet } from './sets.js';
import { meterLink } from './site.js';
import { parseLength, parseQuietHours, parseWhen } from './time.js';

/** What "make this file quiet" means, shared by every command that does it: `hush <file>`, `watch` and `relay`. */

/** Settings that can be turned off again for one run with `--no-…`. */
const SWITCHES = ['light-off', 'keep-aux-fan', 'keep-cover-fan', 'protect-surface'] as const;

/** The options that say how to quiet a file. */
export const HOW_OPTIONS = {
  flags: [...SWITCHES, ...SWITCHES.map((name) => `no-${name}`), 'force', 'no-settings'],
  values: ['as', 'level', ...OWN_OPTIONS, 'quiet-hours', 'start', 'wait-until', 'finish-by', 'add-at-most'],
} as const;

export interface Wait {
  seconds: number;
  /** When start is pressed, epoch milliseconds. */
  pressedAt: number;
}

export interface Job extends FromSettings {
  options: HushOptions;
  quietHours: QuietWindow[] | null;
  startIsNow: boolean;
  /** The printer stands still this long after somebody pressed start, and the print begins at `options.startAt`. */
  wait: Wait | null;
}

/**
 * Turn the command line and the owner's settings into engine options. Every mistake here is
 * found before a file is read. `args` is copied, so a command that runs for days can ask again
 * with a new `now` for every file.
 */
export function jobFrom(typed: ParsedArgs, now: number): Job {
  const args: ParsedArgs = { flags: new Set(typed.flags), values: new Map(typed.values), positionals: typed.positionals };
  for (const name of SWITCHES) {
    if (args.flags.has(name) && args.flags.has(`no-${name}`)) throw new UsageError(`Use either --${name} or --no-${name}, not both.`);
  }
  const allLevels = args.flags.has('ab-levels');
  const ab = allLevels || args.flags.has('ab');
  const finishText = args.values.get('finish-by');
  if (ab && ['quiet-hours', 'finish-by', 'add-at-most', 'wait-until'].some((name) => args.values.has(name))) {
    throw new UsageError(`${allLevels ? '--ab-levels' : '--ab'} makes a test print that switches between normal and quiet blocks. It cannot be combined with --quiet-hours, --finish-by, --add-at-most or --wait-until.`);
  }
  if (allLevels && ['level', ...OWN_OPTIONS].some((name) => args.values.has(name))) throw new UsageError('--ab-levels tries Evening, Night and Silent in one print. Leave out --level and limits of your own.');
  if (finishText !== undefined && args.values.has('add-at-most')) throw new UsageError('Use either --finish-by or --add-at-most, not both.');

  const as = args.values.get('as');
  if (as !== undefined && args.flags.has('no-settings')) throw new UsageError('Use either --as or --no-settings, not both.');
  const fromSettings = args.flags.has('no-settings') ? {} : fillIn(args, as === undefined ? readSettings() : readSet(as));
  const level = levelFrom(args);
  const hoursText = args.values.get('quiet-hours');
  const mostText = args.values.get('add-at-most');
  const startText = args.values.get('start');
  const pressedAt = startText === undefined ? now : parseWhen(startText, now, '--start');
  const waitText = args.values.get('wait-until');
  const startAt = waitText === undefined ? pressedAt : parseWhen(waitText, pressedAt, '--wait-until');
  const wait = waitText === undefined ? null : { seconds: Math.round((startAt - pressedAt) / 1000), pressedAt };
  if (wait !== null && wait.seconds <= 0) throw new UsageError('--wait-until is not after the time start is pressed.');
  if (wait !== null && wait.seconds > LONGEST_WAIT) throw new UsageError(`--wait-until is more than ${LONGEST_WAIT / 3600} hours after the time start is pressed.`);
  const options: HushOptions = { level, startAt };

  // "off" is how one run gets a quiet print from end to end when the settings have quiet hours.
  const quietHours = hoursText === undefined || hoursText === 'off' ? null : parseQuietHours(hoursText);
  if (quietHours !== null) options.quietHours = quietHours;
  if (finishText !== undefined) {
    const finishBy = parseWhen(finishText, startAt, '--finish-by');
    if (finishBy <= startAt) throw new UsageError('--finish-by is not after the start of the print.');
    options.finishBy = finishBy;
  }
  if (mostText !== undefined) options.addAtMost = parseLength(mostText, '--add-at-most');
  if (args.flags.has('light-off')) options.lightOff = true;
  // Left out unless asked for, so the engine's own default applies.
  if (args.flags.has('protect-surface')) options.protectSurface = true;
  if (args.flags.has('no-protect-surface')) options.protectSurface = false;
  if (args.flags.has('keep-aux-fan')) options.limitAuxFan = false;
  if (args.flags.has('keep-cover-fan')) options.limitCoverFan = false;
  if (args.flags.has('force')) options.force = true;
  if (ab) options.abTest = true;
  if (allLevels) options.abLevels = LEVEL_IDS as QuietLevelId[];
  return { options, quietHours, startIsNow: startText === undefined, wait, fromSettings, as: as?.trim().toLowerCase() ?? null };
}

export interface PlateOutcome extends PlateReport {
  output: Uint8Array;
  /** Text of the plan for the noise meter, and the link that opens the meter with it. */
  planCode: string;
  meterLink: string;
  /** The profile the print was sliced with, changed for the next one. */
  presets: OwnPresets;
}

export interface Quieted {
  outcomes: PlateOutcome[];
  /** The finished file, or null when nothing needed changing. */
  bytes: Uint8Array | null;
}

function same(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && Buffer.compare(a, b) === 0;
}

function quietPlate(file: PrintFile, plate: Plate, { options, wait }: Job, showProgress: boolean, label: string): PlateOutcome {
  const progress = progressLine(showProgress);
  let result: HushResult;
  try {
    result = hush(plate.gcode, { ...options, onProgress: (fraction, stage) => progress.update(fraction, stage + label) });
  } catch (error) {
    if (error instanceof HushError) {
      // The engine's sentence names no flag: it serves the web page too.
      const hint = error.code === 'not-u1' ? ' Add --force to process it anyway.' : '';
      throw new RefusedError(`${file.fileName}: ${error.message}${hint}`);
    }
    throw error;
  } finally {
    progress.clear();
  }
  const { report, before } = result;
  const output = wait === null ? result.output : withWait(result.output, wait.seconds, report.after.time);
  const planCode = encodePlan(planTimeline(report));
  const advice = sliceAdvice(before.index.meta, before.total);
  return {
    name: plate.name,
    report,
    changed: !same(output, plate.gcode),
    output,
    planCode,
    meterLink: meterLink(planCode),
    joltSources: joltSources(before.total.hardStartsByFeature),
    advice,
    presets: presetsFor(result, advice),
  };
}

/** Make the chosen plates of a file quiet. Writes nothing. */
export function quiet(input: Pick<Opened, 'bytes' | 'file'>, plate: string | undefined, job: Job, showProgress: boolean): Quieted {
  const chosen = choosePlates(input.file, plate);
  const outcomes = chosen.map((one) => quietPlate(input.file, one, job, showProgress, chosen.length > 1 ? ` (${one.name})` : ''));
  const replaced = new Map<string, Uint8Array>();
  // Written into a package's slice info so the printer's screen shows the new time, not the slicer's.
  const predictedSeconds = new Map<string, number>();
  for (const outcome of outcomes) {
    if (!outcome.changed) continue;
    replaced.set(outcome.name, outcome.output);
    predictedSeconds.set(outcome.name, outcome.report.after.time + (job.wait?.seconds ?? 0));
  }
  return { outcomes, bytes: replaced.size === 0 ? null : savePrintFile(input.bytes, input.file, replaced, { predictedSeconds }) };
}
