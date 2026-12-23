import { existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ParsedArgs } from './args.js';
import { UsageError } from './errors.js';
import { HOW, SETTINGS, fillIn, isPlainName, readSettings, settingsPath, writeSettings } from './settings.js';
import type { Settings } from './settings.js';

/**
 * Settings under a name, for `--as bedroom`: one way to quiet a print for each room or occasion.
 * Each is a file like the settings themselves, in a folder next to them, and takes their place for a run.
 */

const folder = (): string => join(dirname(settingsPath()), 'sets');
const fileOf = (name: string): string => join(folder(), `${name}.json`);

export function setNames(): string[] {
  if (!existsSync(folder())) return [];
  return readdirSync(folder())
    .flatMap((file) => (file.endsWith('.json') && isPlainName(file.slice(0, -'.json'.length)) ? [file.slice(0, -'.json'.length)] : []))
    .sort();
}

/** "level silent, quiet-hours 22:00-07:00", or what Hush does by itself. */
export function setWords(settings: Settings): string {
  const all = Object.entries(settings).map(([name, value]) => `${name} ${value}`);
  return all.length === 0 ? "Hush's own defaults: night, for the whole print" : all.join(', ');
}

export function readSet(typed: string): Settings {
  const name = typed.trim().toLowerCase();
  const names = setNames();
  if (!names.includes(name)) {
    const have = names.length === 0 ? 'You have not saved any yet.' : `You have ${names.join(', ')}.`;
    throw new UsageError(`There are no settings called "${typed}". ${have} Save some with: hush config save ${isPlainName(name) ? name : 'bedroom'} --level silent`);
  }
  return readSettings(fileOf(name), `take it out with "hush config remove ${name}"`);
}

/** Keep what this command line says, on top of the owner's settings, under a name. Returns what is in it and what was there before. */
export function saveSet(typed: string, args: ParsedArgs): { name: string; settings: Settings; replaced: boolean } {
  const name = typed.trim().toLowerCase();
  if (!isPlainName(name)) throw new UsageError(`"${typed}" cannot be a name. Use a word that starts with a letter, for example bedroom.`);
  const all: ParsedArgs = { flags: new Set(args.flags), values: new Map(args.values), positionals: [] };
  // "off" is how a run says that it has no quiet hours; a file says so by not naming any.
  const wholePrint = all.values.get('quiet-hours') === 'off';
  fillIn(all, readSettings());
  if (wholePrint) all.values.delete('quiet-hours');
  const settings = Object.fromEntries(
    HOW.flatMap((key): [string, string][] => {
      const value = all.values.get(key) ?? (all.flags.has(key) ? 'yes' : all.flags.has(`no-${key}`) ? 'no' : undefined);
      if (value === undefined) return [];
      SETTINGS[key]?.check(value, `--${key}`);
      return [[key, value]];
    }),
  );
  const replaced = existsSync(fileOf(name));
  writeSettings(settings, fileOf(name));
  return { name, settings, replaced };
}

export function removeSet(typed: string): string {
  const name = typed.trim().toLowerCase();
  if (!setNames().includes(name)) readSet(typed);
  rmSync(fileOf(name));
  return name;
}
