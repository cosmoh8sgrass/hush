import { basename } from 'node:path';
import { HUSH_VERSION, HushError, HushSession, LEVELS, bestStart } from '@u1-hush/core';
import type { HushOptions, QuietWindow, Start } from '@u1-hush/core';
import { parseArgs } from '../args.js';
import { EXIT, RefusedError, UsageError } from '../errors.js';
import { onePlate, openInput } from '../files.js';
import { duration, percent, table } from '../format.js';
import { expandInputs } from '../inputs.js';
import { HOW_OPTIONS, jobFrom } from '../job.js';
import { progressLine } from '../progress.js';
import { PREDICTED } from '../report.js';
import { usedJson, usedText } from '../settings.js';
import { daysStarts, latestStart, startFinder } from '../starts.js';
import type { StartFinder } from '../starts.js';
import { queueCommand } from './queue.js';
import { printOut } from '../terminal.js';

export const SPEC = { flags: [...HOW_OPTIONS.flags, 'json', 'make'], values: [...HOW_OPTIONS.values, 'plate', 'between', 'calendar'] } as const;

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const two = (n: number): string => String(n).padStart(2, '0');

/** "Thu 07:10", on this computer's clock. */
export function when(at: number): string {
  const d = new Date(at);
  return `${DAYS[d.getDay()]} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** The same moment the way `--start` takes it. */
export function typed(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** "Night during quiet hours 22:00-07:00". A level that every window replaces with its own is not named. */
export function planText(level: HushOptions['level'], windows: readonly QuietWindow[]): string {
  const { label } = typeof level === 'string' ? LEVELS[level] : level;
  const hours = windows.map(({ start, end, level: own }) => `${start}-${end}${own === undefined ? '' : ` at ${LEVELS[own].label}`}`).join(', ');
  return windows.every((window) => window.level !== undefined) ? `Quiet hours ${hours}` : `${label} during quiet hours ${hours}`;
}

function row(start: Start, now: boolean, colours: boolean): string[] {
  const added = Math.abs(start.added) < 30 ? '' : `${start.added > 0 ? '+' : '-'}${duration(start.added)}`;
  const quiet = start.quietSeconds === 0 ? 'none' : `${duration(start.quietSeconds)} (${percent((100 * start.quietSeconds) / start.seconds)})`;
  const [pause] = start.nightPauses;
  const notes = [start.loudStart ? 'start routine in quiet hours' : '', pause === undefined ? '' : `pauses for you at ${when(pause)}`, start.late ? 'too late' : '', start.loosened && !start.late ? 'limits loosened' : ''];
  return [`${when(start.at)}${now ? ' (now)' : ''}`, when(start.finish), duration(start.seconds), added, quiet, ...(colours ? [start.nightToolChanges === 0 ? 'none' : String(start.nightToolChanges)] : []), notes.filter(Boolean).join(', ')];
}

/** What to do, in words: the start that is done first, and the last one that still makes the finish time. */
function advice(best: Start | null, latest: Start | null, first: Start, lead: number, startsNow: boolean, finishBy: number | undefined, calmer: readonly string[]): string[] {
  const routine = `the printer's start routine (heating, homing, calibration: ${duration(lead)})`;
  const lines: string[] = [];
  if (best === null) {
    lines.push(`No start in the next day ${finishBy === undefined ? '' : `is done by ${when(finishBy)} and `}keeps ${routine} out of the quiet hours. Hush cannot make that part quiet.`);
  } else {
    const isFirst = best.at === first.at;
    lines.push(`Best start: ${isFirst && startsNow ? 'now' : when(best.at)}, done ${when(best.finish)}. No other start with the start routine${first.nightPauses.length > 0 && best.nightPauses.length === 0 ? ' and the pauses' : ''} outside the quiet hours is done sooner.`);
    if (best.nightPauses.length > 0) lines.push('This print pauses for you, and every start that keeps the start routine out of the quiet hours has a pause in them.');
    if (!isFirst && first.loudStart) {
      lines.push(`Started ${startsNow ? 'now' : when(first.at)} it would be done ${when(first.finish)}, with ${routine} in the quiet hours. Hush cannot make that part quiet.`);
    }
  }
  if (finishBy !== undefined) {
    lines.push(
      latest === null
        ? `To be done by ${when(finishBy)} the limits have to be loosened, whenever it starts.`
        : `Latest start to be done by ${when(finishBy)} without loosening the limits: ${when(latest.at)}${latest.loudStart ? ', with the start routine in the quiet hours' : ''}.`,
    );
  }
  lines.push(...calmer);
  if (best !== null && best.at === first.at && startsNow) lines.push('Make the file: hush <file> with the same options.');
  else if (best !== null) {
    lines.push(`Make the file for the best start: hush <file> with the same options and --wait-until ${typed(best.at)}`);
    lines.push('You then press start whenever you go to bed, and the printer begins by itself. To press start at that time yourself, use --start in its place.');
  }
  return lines;
}

/** A start that is done later and leaves the night at least half of its tool changes less, when there is one. */
function calmerNight(best: Start | null, starts: readonly Start[], all: number): string[] {
  if (best === null || best.nightToolChanges === 0) return [];
  const calm = starts
    .filter((start) => !start.loudStart && !start.late && start.nightPauses.length === best.nightPauses.length)
    .reduce((fewest, start) => (start.nightToolChanges < fewest.nightToolChanges ? start : fewest), best);
  if (calm.nightToolChanges > best.nightToolChanges / 2) return [];
  const left = calm.nightToolChanges === 0 ? 'none' : String(calm.nightToolChanges);
  return [`Of its ${all} tool changes, ${best.nightToolChanges} fall into the quiet hours with the best start, and ${left} when started ${when(calm.at)} (done ${when(calm.finish)}). Hush slows the way to the dock; the clunk there it can only soften.`];
}

/** `hush plan <file>`: when to start a print, for the next day. With several files, in which order. */
export async function planCommand(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv, SPEC);
  if (args.positionals.length === 0) throw new UsageError('hush plan needs a file, or several to put in order: hush plan <file> --quiet-hours 22:00-07:00');
  if (args.values.has('wait-until')) throw new UsageError('hush plan looks for the best start, so it takes no --wait-until. Use it when you make the file.');
  const job = jobFrom(args, Date.now());
  const { options, quietHours, startIsNow } = job;
  if (quietHours === null) {
    throw new UsageError('hush plan needs your quiet hours: --quiet-hours 22:00-07:00, or once for all with hush config quiet-hours 22:00-07:00.');
  }
  const { paths } = expandInputs(args.positionals);
  if (paths.length > 1) return queueCommand(paths, args, job);
  for (const name of ['make', 'between', 'calendar']) if (args.flags.has(name) || args.values.has(name)) throw new UsageError(`--${name} goes with several prints: hush plan <file> <file>`);
  const input = openInput(paths[0] as string);
  const plate = onePlate(input.file, args.values.get('plate'), 'plan');
  const json = args.flags.has('json');
  const progress = progressLine(!json);
  let finder: StartFinder;
  try {
    const session = new HushSession(plate.gcode);
    session.check(options.force === true);
    finder = startFinder(session, options, (fraction) => progress.update(fraction, 'Working out the times'));
  } catch (error) {
    if (error instanceof HushError) throw new RefusedError(`${input.file.fileName}: ${error.message}${error.code === 'not-u1' ? ' Add --force to plan it anyway.' : ''}`);
    throw error;
  } finally {
    progress.clear();
  }

  const from = options.startAt as number;
  const hourly = daysStarts(from, 60).map(finder.at);
  const fine = daysStarts(from, 5).map(finder.at);
  const best = bestStart(fine);
  const latest = options.finishBy === undefined ? null : latestStart(fine);
  if (json) {
    const { sliced, lead } = finder;
    printOut(
      `${JSON.stringify({ hush: HUSH_VERSION, command: 'plan', input: input.path, plate: plate.name, quietHours, slicedSeconds: sliced, startRoutineSeconds: lead, starts: hourly, best, latest, ...usedJson(job) }, null, 2)}\n`,
    );
    return EXIT.ok;
  }

  // With a finish time, the starts that miss it are no choice. The first one asked about stays, to say so.
  const shown = hourly.filter((start, i) => i === 0 || !start.late);
  const colours = finder.toolChanges > 0;
  const rows = table([['Start', 'Finish', 'Takes', 'Added', 'Quiet', ...(colours ? ['Tool changes in it'] : []), ''], ...shown.map((start, i) => row(start, i === 0 && startIsNow, colours))], [2, 3]);
  const lines = [
    `${basename(input.path)}: ${planText(options.level, quietHours)}. ${duration(finder.sliced)} as sliced.`,
    '',
    ...rows,
    '',
    ...advice(best, latest, hourly[0] as Start, finder.lead, startIsNow, options.finishBy, calmerNight(best, fine, finder.toolChanges)),
    ...usedText(job),
    PREDICTED,
  ];
  printOut(`${lines.join('\n')}\n`);
  return EXIT.ok;
}
