import { existsSync, rmSync } from 'node:fs';
import { HUSH_VERSION } from '@u1-hush/core';
import { parseArgs } from '../args.js';
import { EXIT, UsageError } from '../errors.js';
import { table } from '../format.js';
import { HOW_OPTIONS } from '../job.js';
import { addressOf, namedPrinters } from '../printers.js';
import { HOW, PRINTER_PREFIX, SETTINGS, readSettings, settingOf, settingsPath, writeSettings } from '../settings.js';
import type { Settings } from '../settings.js';
import { readSet, removeSet, saveSet, setNames, setWords } from '../sets.js';
import { printOut } from '../terminal.js';

export const SPEC = { flags: ['json', ...HOW_OPTIONS.flags.filter((name) => name !== 'force')], values: HOW_OPTIONS.values.filter((name) => HOW.includes(name)) } as const;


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
  const sets = setNames().map((name) => [name, setWords(readSet(name))]);
  return [
    ...table([['Setting', 'Value', 'From'], ...rows]),
    ...(sets.length === 0 ? [] : ['', ...table([['Saved under a name', 'Used with --as <name>'], ...sets])]),
    '',
    `Your settings are in ${path}${existsSync(path) ? '' : ', which does not exist yet'}.`,
    'Change one:       hush config level silent',
    'Put it back:      hush config level default',
    'Save a set:       hush config save bedroom --level silent, then: hush <file> --as bedroom',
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
  if (name !== 'save' && (args.values.size > 0 || [...args.flags].some((flag) => flag !== 'json'))) {
    throw new UsageError('Options go with hush config save <name>. A default is set without the dashes: hush config level silent');
  }
  const say = (lines: readonly string[]): void => {
    const saved = (): Record<string, Settings> => Object.fromEntries(setNames().map((one) => [one, readSet(one)]));
    if (args.flags.has('json')) printOut(`${JSON.stringify({ hush: HUSH_VERSION, command: 'config', path, settings: readSettings(path), saved: saved() }, null, 2)}\n`);
    else printOut(`${lines.join('\n')}\n`);
  };
  if (name === undefined) {
    say(show(path));
    return EXIT.ok;
  }
  if (name === 'save' || name === 'remove') {
    const [typedName, ...more] = words;
    if (typedName === undefined || more.length > 0) throw new UsageError(`hush config ${name} takes one name: hush config ${name} bedroom${name === 'save' ? ' --level silent --quiet-hours 22:00-07:00' : ''}`);
    if (name === 'remove') say([`${removeSet(typedName)} is no longer saved.`]);
    else {
      const { name: kept, settings, replaced } = saveSet(typedName, args);
      say([`${replaced ? 'Replaced' : 'Saved'} ${kept}: ${setWords(settings)}.`, `Use it with: hush <file> --as ${kept}`]);
    }
    return EXIT.ok;
  }
  if (name === 'clear') {
    if (words.length > 0) throw new UsageError('hush config clear takes nothing after it.');
    // Works on a file that cannot be read, which is when it is needed most.
    rmSync(path, { force: true });
    say(['Your settings are cleared. Hush does what it does by itself again. What you saved under a name is still there.']);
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
