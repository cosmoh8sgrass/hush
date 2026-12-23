import { networkInterfaces } from 'node:os';
import { HUSH_VERSION } from '@u1-hush/core';
import type { FoundPrinter } from '@u1-hush/printer';
import { parseArgs } from '../args.js';
import { confirm } from '../ask.js';
import { EXIT, UsageError } from '../errors.js';
import { table } from '../format.js';
import { findPrinters, isIn, ownRanges, parseRange } from '../network.js';
import type { Range } from '../network.js';
import { allPrinters, namedPrinters } from '../printers.js';
import { stepLine } from '../progress.js';
import { PRINTER_PREFIX, readSettings, settingsPath, writeSettings } from '../settings.js';
import type { Settings } from '../settings.js';
import { printOut } from '../terminal.js';

/** `hush find`: look for the U1 in the home network, and keep its address. */

export const SPEC = { flags: ['save', 'json'], values: ['network'] } as const;

export function rangesFrom(typed: string | undefined): Range[] {
  if (typed !== undefined) return typed.split(',').map(parseRange);
  const own = ownRanges(networkInterfaces());
  if (own.length === 0) throw new UsageError('This computer is not in a home network. Name the one to look in: --network 192.168.1.0/24');
  return own;
}

/** "Bedroom U1" as a name for the settings, one that is not taken yet. */
function nameFor(printer: FoundPrinter, settings: Settings): string {
  const plain = (printer.name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+|-+$/g, '').slice(0, 24);
  const base = plain === '' ? 'u1' : plain;
  for (let i = 1; ; i++) {
    const name = i === 1 ? base : `${base}-${i}`;
    if (settings[`${PRINTER_PREFIX}${name}`] === undefined && !['default', 'off', 'all', 'localhost'].includes(name)) return name;
  }
}

/**
 * The settings with these printers in them. A printer that got another address from the router is
 * taken for the known one when there is no doubt: one is known, its address was looked at and is
 * empty, and one is found.
 */
export function withFound(settings: Settings, found: readonly FoundPrinter[], ranges: readonly Range[]): { settings: Settings; lines: string[] } {
  const known = allPrinters(settings);
  const fresh = found.filter(({ address }) => !known.some((one) => one.address === address));
  const [only] = fresh;
  if (only === undefined) return { settings, lines: [] };
  const [mine] = known;
  if (known.length === 1 && found.length === 1 && mine !== undefined && isIn(mine.address, ranges)) {
    const key = mine.name === null ? 'printer' : `${PRINTER_PREFIX}${mine.name}`;
    return { settings: { ...settings, [key]: only.address }, lines: [`${key} is now ${only.address} (was ${mine.address}, where no printer answered).`] };
  }
  if (known.length === 0 && fresh.length === 1) return { settings: { ...settings, printer: only.address }, lines: [`printer is now ${only.address}.`] };
  let next = settings;
  const lines = fresh.map((printer) => {
    const key = `${PRINTER_PREFIX}${nameFor(printer, next)}`;
    next = { ...next, [key]: printer.address };
    return `${key} is now ${printer.address}.`;
  });
  return { settings: next, lines };
}

export async function findCommand(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv, SPEC);
  if (args.positionals.length > 0) throw new UsageError(`hush find takes no name. To look in another network: hush find --network ${args.positionals[0]}`);
  const ranges = rangesFrom(args.values.get('network'));
  const json = args.flags.has('json');
  const looked = ranges.map(({ text }) => text).join(', ');
  const step = stepLine(!json);
  step.update(`Looking in ${looked}`);
  const found = await findPrinters(ranges).finally(() => step.clear());
  const settings = readSettings();
  const u1s = found.filter(({ u1 }) => u1);
  const { settings: next, lines } = withFound(settings, u1s, ranges);

  if (json) {
    if (args.flags.has('save') && lines.length > 0) writeSettings(next);
    printOut(`${JSON.stringify({ hush: HUSH_VERSION, command: 'find', looked: ranges.map(({ text }) => text), found, saved: args.flags.has('save') ? lines : [] }, null, 2)}\n`);
    return u1s.length > 0 ? EXIT.ok : EXIT.refused;
  }
  const say = (text: readonly string[]): void => void printOut(`${text.join('\n')}\n`);
  if (u1s.length === 0) {
    say([
      `No Snapmaker U1 answered in ${looked}.`,
      ...(found.length === 0 ? [] : [`Other printers with Klipper: ${found.map(({ address }) => address).join(', ')}.`]),
      "Is it on, and in the same network as this computer? Some routers keep Wi-Fi guests apart. Your router's own page lists what is connected to it.",
      'Another network: hush find --network 192.168.20.0/24',
    ]);
    return EXIT.refused;
  }
  const nameOf = (address: string): string => namedPrinters(settings).find((one) => one.address === address)?.name ?? (settings['printer'] === address ? 'printer' : '');
  say(table([['Printer', 'Address', 'State', 'In your settings'], ...found.map(({ address, u1, name, state }) => [u1 ? `Snapmaker U1${name === null ? '' : ` "${name}"`}` : 'another one with Klipper', address, state, nameOf(address)])]));
  if (lines.length === 0) return EXIT.ok;
  const one = lines.length === 1;
  if (!args.flags.has('save') && !(await confirm(one ? 'Keep it in your settings, so that you need not type its address?' : `Keep the ${lines.length} new ones in your settings, each with a name?`))) {
    say(['', `To keep ${one ? 'it' : 'them'}: hush find --save`]);
    return EXIT.ok;
  }
  writeSettings(next);
  say(['', ...lines, `Saved in ${settingsPath()}. When the router gives the printer another address, run hush find again.`]);
  return EXIT.ok;
}
