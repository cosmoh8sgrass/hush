import { HUSH_VERSION, hush, isHushed, openPrintFile } from '@u1-hush/core';
import type { HushOptions, QuietWindow } from '@u1-hush/core';
import { downloadPrint, formatSchedule, nightsBy, nightsSoFar, parseSchedule, scheduleWords, usesOwn } from '@u1-hush/printer';
import type { NightLevel, NightPrint, NightSchedule, Nights, QuietBy } from '@u1-hush/printer';
import { parseArgs } from '../args.js';
import { EXIT, UsageError } from '../errors.js';
import { clock, duration, table } from '../format.js';
import { parseLevel } from '../limits.js';
import { stepLine } from '../progress.js';
import { readSettings } from '../settings.js';
import { parseQuietHours } from '../time.js';
import { baseOf, withPrinterErrors } from './printer.js';
import { printOut } from '../terminal.js';

/** `hush nights`: which prints ran in quiet hours, and what is known about whether they were quiet. */

export const SPEC = { flags: ['json', 'all', 'no-example'], values: ['printer', 'days', 'quiet-hours', 'level'] } as const;

const DAYS = 30;
/** The printer keeps its record for as long as nobody clears it. */
const MOST_DAYS = 3650;
/** What is listed without --all. */
const LISTED = 15;
/** Larger prints take minutes over Wi-Fi, and this is only an example. */
const EXAMPLE_BYTES = 60 * 1024 * 1024;
/** Off by this much, the printer's clock puts prints into the wrong hours. */
const CLOCK_OFF_MIN = 10;

const SAYS: Record<QuietBy, string> = { file: 'a file from Hush', hours: 'night hours were set', name: 'perhaps: its name', unknown: 'nothing says so' };

const offsetAt = (at: number): number => -new Date(at).getTimezoneOffset();
/** "Mon 21 Dec 22:10" */
const day = (at: number): string => {
  const [time, date] = clock(at, 0, offsetAt(at)).split(' on ') as [string, string];
  return `${date} ${time}`;
};
const date = (at: number): string => day(at).replace(/^\w+ (.*) [\d:]+$/, '$1');
const prints = (count: number): string => (count === 1 ? '1 print' : `${count} prints`);

/** What the engine takes for these hours, or null when they use limits of the owner's own, which only the printer has. */
const windowsFor = (hours: NightSchedule): QuietWindow[] | null => (usesOwn(hours) ? null : parseQuietHours(formatSchedule(hours)));

export interface Example {
  path: string;
  /** Seconds it takes as sliced and as a quiet file, by Hush's prediction. */
  before: number;
  after: number;
  /** When it would have been done, had it started when it did. */
  done: number;
}

/** What Hush makes of a print that started then. Null for one that is not for the U1, that it cannot read, or that these hours leave as it is. */
export function exampleFrom(bytes: Uint8Array, { path, name, start }: Pick<NightPrint, 'path' | 'name' | 'start'>, windows: readonly QuietWindow[]): Example | null {
  const options: HushOptions = { level: 'night', quietHours: [...windows], startAt: start, utcOffsetMinutes: offsetAt(start) };
  try {
    const [plate] = openPrintFile(bytes, name).plates;
    if (plate === undefined || isHushed(plate.gcode)) return null;
    const { before, after } = hush(plate.gcode, options).report;
    return { path, before: before.time, after: after.time, done: start + after.time * 1000 };
  } catch {
    return null;
  }
}

/** What a quiet file would have done to the newest print that nothing says was quiet. */
async function exampleOf(base: string, { hours, prints: ran }: Nights, step: (text: string) => void): Promise<Example | null> {
  const windows = hours === null ? null : windowsFor(hours);
  const last = ran.find(({ quiet, there, status, path }) => quiet === 'unknown' && there && status === 'completed' && !path.startsWith('.udisk/'));
  if (windows === null || last === undefined) return null;
  const size = await fetch(`${base}/server/files/metadata?filename=${encodeURIComponent(last.path)}`).then(async (answer) => ((await answer.json()) as { result?: { size?: number } }).result?.size, () => undefined);
  if (size === undefined || size > EXAMPLE_BYTES) return null;
  const bytes = await downloadPrint(base, last.path, (share) => step(`Fetching ${last.name}, ${Math.round(share * 100)} %`));
  step(`Working out ${last.name}`);
  return exampleFrom(bytes, last, windows);
}

/** The whole answer, in the owner's words. */
export function nightsText(nights: Nights, { printer, days, all, example }: { printer: string; days: number; all: boolean; example: Example | null }): string[] {
  const { hours, prints: ran, ofPrinter, setSince, recordFrom, clockAhead, others, brief, cut } = nights;
  const words = scheduleWords(hours as NightSchedule);
  const total = ran.reduce((sum, { nightSeconds }) => sum + nightSeconds, 0);
  const by = (quiet: QuietBy): string | null => {
    const { count, seconds } = nightsBy(ran, quiet);
    return count === 0 ? null : `${prints(count)}, ${duration(seconds)}`;
  };
  const span = days === 1 ? 'day' : `${days} days`;
  const rest = [others === 0 ? '' : ` ${prints(others)} ran only at other times.`, brief === 0 ? '' : ` ${prints(brief)} spent less than a minute in them, and ${brief === 1 ? 'is' : 'are'} left out.`].join('');
  const lines = [
    `Quiet hours: ${words}${ofPrinter ? ', as set on the printer' : ''}`,
    ran.length === 0
      ? `No print ran in them in the last ${span}.${rest === '' ? ' The printer has no other prints from that time either.' : rest}`
      : `${prints(ran.length)} ran in them in the last ${span}, for ${duration(total)} of quiet hours.${rest}`,
  ];
  if (cut > 0) lines.push(`${prints(cut)} ${cut === 1 ? 'was' : 'were'} cut off, as by a power cut. The record does not say when, so ${cut === 1 ? 'it is' : 'they are'} in none of these numbers.`);
  if (recordFrom !== null) lines.push(`The printer's record begins on ${date(recordFrom)}.`);
  if (Math.abs(clockAhead) >= CLOCK_OFF_MIN) {
    lines.push(`Careful: the printer's clock is ${duration(Math.abs(clockAhead) * 60)} ${clockAhead > 0 ? 'ahead of' : 'behind'} this computer's now. The record goes by it, so prints may be counted in the wrong hours.`);
  }
  const [file, set, name, unknown] = [by('file'), by('hours'), by('name'), by('unknown')];
  if (ran.length > 0) {
    lines.push('');
    if (file !== null) lines.push(`Quiet file from Hush       ${file}`);
    if (set !== null) lines.push(`Night hours were set       ${set}, since ${day(setSince as number)}`);
    if (name !== null) lines.push(`Perhaps a quiet file       ${name}: named like one, but the file is gone or was replaced`);
    if (unknown !== null) lines.push(`Nothing says it was quiet  ${unknown}`);
    lines.push('', 'The printer does not record whether quiet mode was on. So a print you switched by hand is not told apart here, nor a night on which you switched it off.');
    const shown = all ? ran : ran.slice(0, LISTED);
    lines.push('', ...table([['Started', 'In quiet hours', 'Quiet?', 'Print'], ...shown.map((print) => [day(print.start), duration(print.nightSeconds), SAYS[print.quiet], `${print.path}${endOfPrint(print)}`])], [1]));
    if (shown.length < ran.length) lines.push(`${ran.length - shown.length} older ones are not shown. All of them: hush nights --all`);
  }
  lines.push('', ...nextText(nights, printer));
  if (example !== null) {
    const added = example.after - example.before;
    lines.push(
      Math.abs(added) < 60
        ? `As a quiet file for these hours, ${example.path} would have taken as long as it did.`
        : `As a quiet file for these hours, ${example.path} would have taken ${duration(example.after)} instead of ${duration(example.before)}, and been done at ${clock(example.done, example.done, offsetAt(example.done))}. That is Hush's prediction.`,
    );
  }
  return lines;
}

const endOfPrint = ({ status }: NightPrint): string => (status === 'completed' ? '' : status === 'in_progress' ? ' (still running)' : status === 'cancelled' ? ' (cancelled)' : ' (did not finish)');

/** What happens tonight, and what to do when that is nothing. */
function nextText({ hours, ofPrinter, prints: ran }: Nights, printer: string): string[] {
  if (ofPrinter) return ['Tonight: the printer goes quiet by itself in these hours, whatever you print.'];
  const loud = ran.filter(({ quiet }) => quiet === 'unknown').length;
  const typed = formatSchedule(hours as NightSchedule);
  const command = `hush night ${typed.includes(' ') || typed.includes(',') ? `"${typed}"` : typed} --printer ${printer}`;
  return [`Tonight: nothing makes the printer quiet by itself. With these hours on it, ${loud === 0 ? 'every print in them runs quiet' : loud === 1 ? 'that print would have run quiet' : `those ${loud} prints would have run quiet`}: ${command}`];
}

export async function nightsCommand(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv, SPEC);
  if (args.positionals.length > 0) throw new UsageError(`"${args.positionals[0]}" is not part of hush nights. To set night hours: hush night 22:00-07:00`);
  const base = baseOf(args, 'hush nights');
  const settings = readSettings();
  const daysText = args.values.get('days');
  const days = daysText === undefined ? DAYS : Number(daysText);
  if (!Number.isInteger(days) || days < 1 || days > MOST_DAYS) throw new UsageError(`--days "${daysText}" is not a number of days.`);
  const level: NightLevel = parseLevel(args.values.get('level') ?? settings['level'] ?? 'night', '--level');
  const read = (text: string | undefined): NightSchedule | null => {
    if (text === undefined || text === 'off') return null;
    // Said the way every other command says it.
    parseQuietHours(text);
    return parseSchedule(text, level);
  };
  const typed = read(args.values.get('quiet-hours'));
  const json = args.flags.has('json');
  const step = stepLine(!json);
  step.update('Reading the printer\'s record');
  const answer = await withPrinterErrors(async () => {
    const nights = await nightsSoFar(base, { hours: typed, usual: read(settings['quiet-hours']), days });
    if (nights.hours === null) return null;
    return { nights, example: args.flags.has('no-example') ? null : await exampleOf(base, nights, (text) => step.update(text)) };
  }).finally(() => step.clear());
  if (answer === null) throw new UsageError('This printer has no night hours, and there are none in your settings. Say which hours to look at: hush nights --quiet-hours 22:00-07:00');
  const { nights, example } = answer;
  if (json) {
    const { hours, ...rest } = nights;
    printOut(`${JSON.stringify({ hush: HUSH_VERSION, command: 'nights', printer: base, days, hours: formatSchedule(hours as NightSchedule), ...rest, example }, null, 2)}\n`);
  } else printOut(`${nightsText(nights, { printer: args.values.get('printer') as string, days, all: args.flags.has('all'), example }).join('\n')}\n`);
  return EXIT.ok;
}
