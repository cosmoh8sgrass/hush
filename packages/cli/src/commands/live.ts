import { HUSH_VERSION } from '@u1-hush/core';
import { NIGHT_LEVELS, PrinterError, minuteOf, printerBase, printerNow, switchQuiet } from '@u1-hush/printer';
import type { PrintNow, PrinterNow } from '@u1-hush/printer';
import { parseArgs } from '../args.js';
import { EXIT, RefusedError, UsageError } from '../errors.js';
import { duration, whole } from '../format.js';

/** `hush on`, `hush off` and `hush status`: quiet mode of a printer that is running, through its macros. */

export const SPEC = { flags: ['json', 'quiet'], values: ['printer', 'until', 'level'] } as const;

const DONE: Record<Exclude<PrintNow['state'], 'printing' | 'paused'>, string> = {
  idle: 'Nothing is printing.',
  busy: 'No print. The printer is busy with a routine of its own.',
  complete: 'The last print is done.',
  cancelled: 'The last print was cancelled.',
  error: 'The last print stopped with an error.',
};

function printText({ state, file, layer, layers, secondsLeft, unloads }: PrintNow): string {
  if (state !== 'printing' && state !== 'paused') return DONE[state];
  const where = layer === null ? '' : `, layer ${layer}${layers === null ? '' : ` of ${layers}`}`;
  const left = secondsLeft === null ? '' : `, about ${duration(secondsLeft)} left at the pace so far`;
  const end = unloads === 0 ? '' : ` When it ends the printer unloads ${unloads === 1 ? 'the filament' : `${unloads} filaments`}: heating, the part fan at full speed and wiping moves that Hush does not slow down.`;
  return `${state === 'paused' ? 'Paused' : 'Printing'}: ${file ?? 'a file'}${where}${left}.${end}`;
}

/** What the printer does now, one fact per line. */
export function nowText({ print, quiet, reason, limits, chamber, coverFan, light }: PrinterNow): string[] {
  const mode = quiet.mode === 'on' ? `on, level ${quiet.level}` : quiet.mode === 'armed' ? `waiting, level ${quiet.level}` : 'off';
  const asked = limits.asked === null ? '' : ` The print asked for ${whole(limits.asked.velocity)} mm/s and ${whole(limits.asked.accel)} mm/s².`;
  const room = [
    ...(chamber === null ? [] : [`Chamber ${Math.round(chamber)} °C.`]),
    ...(coverFan === null ? [] : [`Top cover fan ${coverFan > 0 ? `at ${Math.round(coverFan * 100)} %` : 'off'}.`]),
    ...(light === null ? [] : [`Chamber light ${light ? 'on' : 'off'}.`]),
  ];
  return [`Quiet mode: ${mode}. ${reason}`, printText(print), `Limits in force: ${whole(limits.velocity)} mm/s and ${whole(limits.accel)} mm/s².${asked}`, ...(room.length === 0 ? [] : [room.join(' ')])];
}

async function live(command: 'on' | 'off' | 'status', argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv, SPEC);
  const [word, ...more] = args.positionals;
  const named = args.values.get('level') ?? word;
  const until = args.values.get('until');
  if (more.length > 0 || (word !== undefined && (command !== 'on' || args.values.has('level')))) {
    throw new UsageError(`"${more[0] ?? word}" is not part of hush ${command}.${command === 'on' ? ' It takes one level: hush on silent --printer <address>' : ''}`);
  }
  if (command !== 'on' && args.values.has('level')) throw new UsageError(`--level does not go with hush ${command}.`);
  const level = NIGHT_LEVELS.find((known) => known === named);
  if (named !== undefined && level === undefined) throw new UsageError(`"${named}" is not a level. Use evening, night, silent or own.`);
  if (until !== undefined && command === 'status') throw new UsageError('--until goes with hush on and hush off.');
  if (until !== undefined && minuteOf(until) === null) throw new UsageError(`--until "${until}" is not a time. Write it like 07:00.`);
  const address = args.values.get('printer');
  if (address === undefined) throw new UsageError(`hush ${command} needs the printer's address: --printer 192.168.1.50`);
  const found = printerBase(address);
  if (!found.ok) throw new UsageError(found.error);

  try {
    const now = command === 'status' ? await printerNow(found.base) : await switchQuiet(found.base, { on: command === 'on', level, until: until?.trim() });
    if (args.flags.has('json')) process.stdout.write(`${JSON.stringify({ hush: HUSH_VERSION, command, printer: found.base, now }, null, 2)}\n`);
    else if (!args.flags.has('quiet')) process.stdout.write(`${nowText(now).join('\n')}\n`);
  } catch (error) {
    if (!(error instanceof PrinterError)) throw error;
    const missing = error.message.startsWith('Hush is not on this printer');
    throw new RefusedError(missing ? `${error.message.split('. ')[0]}. Put it there with: hush night 22:00-07:00 --printer ${address}` : error.message);
  }
  return EXIT.ok;
}

export const onCommand = (argv: readonly string[]): Promise<number> => live('on', argv);
export const offCommand = (argv: readonly string[]): Promise<number> => live('off', argv);
export const statusCommand = (argv: readonly string[]): Promise<number> => live('status', argv);
