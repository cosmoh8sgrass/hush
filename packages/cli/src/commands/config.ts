import { existsSync, rmSync } from 'node:fs';
import { HUSH_VERSION } from '@u1-hush/core';
import { parseArgs } from '../args.js';
import { EXIT, UsageError } from '../errors.js';
import { table } from '../format.js';
import { addressOf, namedPrinters } from '../printers.js';
import { PRINTER_PREFIX, SETTINGS, readSettings, settingOf, settingsPath, writeSettings } from '../settings.js';
import type { Settings } from '../settings.js';

export const SPEC = { flags: ['json'], values: [] } as const;

/** "off" puts back a setting that is about having one at all. For a fan it could mean 0 %, so there it is refused as a value. */
const CAN_BE_OFF = new Set(['quiet-hours', 'printer', 'add-at-most']);

function show(path: string): string[] {
  const settings = readSettings(path);
  const rows = Object.entries(SETTINGS).flatMap(([name, { without }]) => {
    const own = settings[name];
    const printers = name === 'printer' ? namedPrinters(settings).map((one) => [`${PRINTER_PREFIX}${one.name}`, one.address, 'your settings']) : [];
    const none = printers.length === 1 ? `${printers[0]?.[1]}, the only one` : printers.length > 1 ? 'none, so say --printer <name>' : without;
    return [[name, own ?? none, own === undefined ? 'Hush' : 'your settings'], ...printers];
  });
  return [
    ...table([['Setting', 'Value', 'From'], ...rows]),
    '',
    `Your settings are in ${path}${existsSync(path) ? '' : ', which does not exist yet'}.`,
    'Change one:       hush config level silent',
    'Put it back:      hush config level default',
    'Anything typed on the command line wins over a setting; --no-settings leaves them all out.',
  ];
}

/** The usual printer cannot be one that is gone. */
function withoutUsual(settings: Settings, gone: string): Settings {
  if (settings['printer'] === undefined || `${PRINTER_PREFIX}${settings['printer'].toLowerCase()}` !== gone) return settings;
  const { printer: _, ...others } = settings;
  return others;
}

export function configCommand(argv: readonly string[]): number {
  const args = parseArgs(argv, SPEC);
  const [typed, ...words] = args.positionals;
  const name = typed?.toLowerCase();
  const path = settingsPath();
  const say = (lines: readonly string[]): void => {
    if (args.flags.has('json')) process.stdout.write(`${JSON.stringify({ hush: HUSH_VERSION, command: 'config', path, settings: readSettings(path) }, null, 2)}\n`);
    else process.stdout.write(`${lines.join('\n')}\n`);
  };
  if (name === undefined) {
    say(show(path));
    return EXIT.ok;
  }
  if (name === 'clear') {
    if (words.length > 0) throw new UsageError('hush config clear takes nothing after it.');
    // Works on a file that cannot be read, which is when it is needed most.
    rmSync(path, { force: true });
    say(['Your settings are cleared. Hush does what it does by itself again.']);
    return EXIT.ok;
  }

  const setting = settingOf(name);
  if (!setting) throw new UsageError(`"${name}" is not a setting. The settings are ${Object.keys(SETTINGS).join(', ')}, and printer.<name> for each of several printers.`);
  // PowerShell splits 13:00-14:00,22:00-07:00 at the comma into two words; they belong together.
  const value = words.join(name === 'quiet-hours' ? ',' : ' ').trim();
  const settings = readSettings(path);
  if (value === '') {
    say([`${name}: ${settings[name] ?? `${setting.without} (Hush's own)`}`, `Values: ${setting.about}; "default" puts it back.`]);
    return EXIT.ok;
  }
  const { [name]: before, ...others } = settings;
  if (value === 'default' || (value === 'off' && (CAN_BE_OFF.has(name) || name.startsWith(PRINTER_PREFIX)))) {
    const left = withoutUsual(others, name);
    writeSettings(left, path);
    if (left !== others) say([`${name} is no longer set, and neither is the usual printer, which was that one.`]);
    else say([before === undefined ? `${name} was not set. Without it: ${setting.without}.` : `${name} is no longer set. Without it: ${setting.without}.`]);
    return EXIT.ok;
  }
  setting.check(value, name);
  // A name that is not there would be taken for a host later, on a night when nobody looks.
  if (name === 'printer') addressOf(value, () => settings);
  writeSettings({ ...others, [name]: value }, path);
  say([`${name} is now ${value}${before === undefined || before === value ? '' : ` (was ${before})`}. Saved in ${path}.`]);
  return EXIT.ok;
}
