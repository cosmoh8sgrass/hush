import { HUSH_VERSION } from '@u1-hush/core';
import { NIGHT_LEVELS, PrinterError, leftLimits, minuteOf, printerBase, printerNow, resetLimits, switchQuiet } from '@u1-hush/printer';
import type { LeftLimit, PrintNow, PrinterNow } from '@u1-hush/printer';
import { parseArgs } from '../args.js';
import { EXIT, RefusedError, UsageError } from '../errors.js';
import { duration, whole } from '../format.js';
import { allPrinters, askEach, withPrinter } from '../printers.js';
import { readSettings } from '../settings.js';
import { parseLength } from '../time.js';

/** `hush on`, `hush off` and `hush status`: quiet mode of a printer that is running, through its macros. */

export const SPEC = { flags: ['json', 'quiet'], values: ['printer', 'until', 'for', 'level'] } as const;

const DONE: Record<Exclude<PrintNow['state'], 'printing' | 'paused'>, string> = {
  idle: 'Nothing is printing.',
  busy: 'No print. The printer is busy with a routine of its own.',
  complete: 'The last print is done.',
  cancelled: 'The last print was cancelled.',
  error: 'The last print stopped with an error.',
};

export function printText({ state, file, layer, layers, secondsLeft, unloads }: PrintNow): string {
  if (state !== 'printing' && state !== 'paused') return DONE[state];
  const where = layer === null ? '' : `, layer ${layer}${layers === null ? '' : ` of ${layers}`}`;
  const left = secondsLeft === null ? '' : `, about ${duration(secondsLeft)} left at the pace so far`;
  const end = unloads === 0 ? '' : ` When it ends the printer unloads ${unloads === 1 ? 'the filament' : `${unloads} filaments`}: heating, the part fan at full speed and wiping moves that Hush does not slow down.`;
  return `${state === 'paused' ? 'Paused' : 'Printing'}: ${file ?? 'a file'}${where}${left}.${end}`;
}

/** "top speed 200 instead of 500 mm/s" for each. */
export const lowWords = (low: readonly LeftLimit[]): string => low.map(({ words, unit, now, own }) => `${words} ${whole(now)} instead of ${whole(own)} ${unit}`).join(', ');

const lowText = (low: readonly LeftLimit[]): string[] =>
  low.length === 0 ? [] : [`Still slowed down: ${lowWords(low)}. That is what a cancelled quiet print leaves behind, or a line typed in the console. Back to the printer's own limits: hush reset`];

/** What the printer does now, one fact per line. */
export function nowText({ print, quiet, reason, limits, chamber, coverFan, light }: PrinterNow, low: readonly LeftLimit[] = []): string[] {
  const mode = quiet.mode === 'on' ? `on, level ${quiet.level}` : quiet.mode === 'armed' ? `waiting, level ${quiet.level}` : 'off';
  const asked = limits.asked === null ? '' : ` The print asked for ${whole(limits.asked.velocity)} mm/s and ${whole(limits.asked.accel)} mm/s².`;
  const room = [
    ...(chamber === null ? [] : [`Chamber ${Math.round(chamber)} °C.`]),
    ...(coverFan === null ? [] : [`Top cover fan ${coverFan > 0 ? `at ${Math.round(coverFan * 100)} %` : 'off'}.`]),
    ...(light === null ? [] : [`Chamber light ${light ? 'on' : 'off'}.`]),
  ];
  return [`Quiet mode: ${mode}. ${reason}`, printText(print), `Limits in force: ${whole(limits.velocity)} mm/s and ${whole(limits.accel)} mm/s².${asked}`, ...lowText(low), ...(room.length === 0 ? [] : [room.join(' ')])];
}

function baseOf(address: string): string {
  const found = printerBase(address);
  if (!found.ok) throw new UsageError(found.error);
  return found.base;
}

/** Run something that talks to a printer, and turn what it could not do into one plain sentence. */
async function plainly<T>(address: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof PrinterError)) throw error;
    const missing = error.message.startsWith('Hush is not on this printer');
    throw new RefusedError(missing ? `${error.message.split('. ')[0]}. Put it there with: hush night 22:00-07:00 --printer ${address}` : error.message);
  }
}

async function live(command: 'on' | 'off' | 'status', argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv, SPEC);
  const [word, ...more] = args.positionals;
  const named = args.values.get('level') ?? word;
  const until = args.values.get('until');
  const length = args.values.get('for');
  if (more.length > 0 || (word !== undefined && (command !== 'on' || args.values.has('level')))) {
    throw new UsageError(`"${more[0] ?? word}" is not part of hush ${command}.${command === 'on' ? ' It takes one level: hush on silent --printer <address>' : ''}`);
  }
  if (command !== 'on' && args.values.has('level')) throw new UsageError(`--level does not go with hush ${command}.`);
  const level = NIGHT_LEVELS.find((known) => known === named);
  if (named !== undefined && level === undefined) throw new UsageError(`"${named}" is not a level. Use evening, night, silent or own.`);
  if ((until ?? length) !== undefined && command === 'status') throw new UsageError(`--${until === undefined ? 'for' : 'until'} goes with hush on and hush off.`);
  if (until !== undefined && length !== undefined) throw new UsageError('--until and --for both say when it ends. Use one of them.');
  if (until !== undefined && minuteOf(until) === null) throw new UsageError(`--until "${until}" is not a time. Write it like 07:00.`);
  const minutes = length === undefined ? undefined : parseLength(length, '--for') / 60;
  if (minutes !== undefined && !(minutes >= 1 && minutes < 1440)) throw new UsageError('--for takes from one minute to less than a day, like 45m or 1h30m.');
  const address = args.values.get('printer');
  if (address === undefined) throw new UsageError(`hush ${command} needs the printer's address: --printer 192.168.1.50. Look for it once and keep it: hush find`);
  const base = baseOf(address);
  const { now, low } = await plainly(address, async () =>
    command === 'status' ? look(base) : { now: await switchQuiet(base, { on: command === 'on', level, until: until?.trim(), minutes }), low: [] },
  );
  if (args.flags.has('json')) process.stdout.write(`${JSON.stringify({ hush: HUSH_VERSION, command, printer: base, now, ...(command === 'status' ? { low } : {}) }, null, 2)}\n`);
  else if (!args.flags.has('quiet')) process.stdout.write(`${nowText(now, low).join('\n')}\n`);
  return EXIT.ok;
}

/** The printer now, and the quiet limits it is left with when nothing prints. */
async function look(base: string): Promise<{ now: PrinterNow; low: LeftLimit[] }> {
  const now = await printerNow(base);
  // While it prints or does something of its own, its limits are what they should be.
  const low = ['printing', 'paused', 'busy'].includes(now.print.state) ? [] : (await leftLimits(base)).low;
  return { now, low };
}

/** Without a printer on the command line: every one the owner has, each under its name. */
async function statusOfAll(argv: readonly string[]): Promise<number | null> {
  const args = parseArgs(argv, SPEC);
  if (args.values.has('printer') || args.positionals.length > 0 || args.values.size > 0) return null;
  const printers = allPrinters(readSettings());
  if (printers.length < 2) return null;
  const answers = await askEach(printers, async ({ address }) => {
    const base = baseOf(address);
    return { printer: base, ...(await plainly(address, () => look(base))) };
  });
  if (args.flags.has('json')) {
    const all = answers.map(({ name, address, ...one }) => ({ name, ...('error' in one ? { printer: baseOf(address), error: one.error } : one.answer) }));
    process.stdout.write(`${JSON.stringify({ hush: HUSH_VERSION, command: 'status', printers: all }, null, 2)}\n`);
  } else if (!args.flags.has('quiet')) {
    const lines = answers.map(({ name, address, ...one }) => [name ?? address, ...('error' in one ? [one.error] : nowText(one.answer.now, one.answer.low)).map((line) => `  ${line}`)]);
    process.stdout.write(`${lines.map((block) => block.join('\n')).join('\n\n')}\n`);
  }
  // One that is switched off is no mistake. None at all is.
  return answers.every((one) => 'error' in one) ? EXIT.refused : EXIT.ok;
}

export const onCommand = (argv: readonly string[]): Promise<number> => live('on', argv);
export const offCommand = (argv: readonly string[]): Promise<number> => live('off', argv);
export const statusCommand = async (argv: readonly string[]): Promise<number> => (await statusOfAll(argv)) ?? live('status', withPrinter(argv));

export const RESET_SPEC = { flags: ['json', 'quiet'], values: ['printer'] } as const;

/** `hush reset`: the printer's own limits again, after a quiet print that was cancelled. */
export async function resetCommand(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv, RESET_SPEC);
  if (args.positionals.length > 0) throw new UsageError(`"${args.positionals[0]}" is not part of hush reset. A file is given back with hush undo.`);
  const address = args.values.get('printer');
  if (address === undefined) throw new UsageError("hush reset needs the printer's address: --printer 192.168.1.50. Look for it once and keep it: hush find");
  const base = baseOf(address);
  const low = await plainly(address, () => resetLimits(base));
  if (args.flags.has('json')) process.stdout.write(`${JSON.stringify({ hush: HUSH_VERSION, command: 'reset', printer: base, low }, null, 2)}\n`);
  else if (!args.flags.has('quiet')) {
    process.stdout.write(`${low.length === 0 ? 'The printer has its own limits. Nothing was left behind by a quiet print.' : `The printer has its own limits again. Before: ${lowWords(low)}.`}\n`);
  }
  return EXIT.ok;
}
