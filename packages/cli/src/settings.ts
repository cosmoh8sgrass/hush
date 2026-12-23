import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ParsedArgs } from './args.js';
import { RefusedError, UsageError } from './errors.js';
import { LEVEL_IDS, LIMIT_OPTIONS, OWN_OPTIONS, avoidedSpeeds, limitValue, parseLevel } from './limits.js';
import { printerUrl } from './moonraker.js';
import { parseLength, parseQuietHours } from './time.js';

/**
 * The owner's defaults: options that need not be typed every time. A plain JSON file whose
 * names are the names of the options, so what is in it can be read and explained.
 */

interface Setting {
  /** What Hush does when neither the file nor the command line says anything. */
  without: string;
  about: string;
  /** Every value it can have, when that is a short list of words. */
  choices?: readonly string[];
  /** Throws a `UsageError` for a value that cannot be used. */
  check: (text: string, shown: string) => void;
}

const YES_NO: Pick<Setting, 'choices' | 'check'> = {
  choices: ['yes', 'no'],
  check: (text, shown) => {
    if (text !== 'yes' && text !== 'no') throw new UsageError(`${shown} is yes or no, not "${text}".`);
  },
};

/** A login in the address would be a password in a plain text file. */
function printerAddress(text: string): void {
  const url = printerUrl(text);
  if (url.username !== '' || url.password !== '') {
    throw new UsageError('The settings file is plain text, so Hush does not keep a login in it. Give the address without the name and password.');
  }
}

export const SETTINGS: Readonly<Record<string, Setting>> = {
  level: { without: 'night', about: 'evening, night or silent', choices: LEVEL_IDS, check: (text, shown) => void parseLevel(text, shown) },
  'quiet-hours': { without: 'none: the whole print is quiet', about: 'for example 22:00-07:00', check: (text, shown) => void parseQuietHours(text, shown) },
  printer: { without: 'none', about: "the printer's address", check: printerAddress },
  'light-off': { without: 'no', about: 'yes switches the chamber light off in quiet layers', ...YES_NO },
  ...Object.fromEntries(
    Object.entries(LIMIT_OPTIONS).map(([name, { min, max, unit }]): [string, Setting] => [
      name,
      { without: "the level's own", about: `${min} to ${max} ${unit}, or sliced`, check: (text, shown) => void limitValue(name, text, shown) },
    ]),
  ),
  avoid: { without: 'none', about: 'speeds your printer is loud at, for example 120-180', check: (text, shown) => void avoidedSpeeds(text, shown) },
  'add-at-most': { without: 'no limit', about: 'the most time a print may gain, for example 45m', check: (text, shown) => void parseLength(text, shown) },
  'protect-surface': { without: 'only when some layers stay as sliced', about: 'yes leaves outer walls as sliced, no slows them', ...YES_NO },
  'keep-aux-fan': { without: 'no', about: 'yes leaves the auxiliary fan as sliced', ...YES_NO },
  'keep-cover-fan': { without: 'no', about: 'yes leaves the fan of the top cover as sliced', ...YES_NO },
};

export type Settings = Readonly<Record<string, string>>;

/** `HUSH_CONFIG` names another file, for a second set of defaults or a test. */
export function settingsPath(): string {
  const asked = process.env['HUSH_CONFIG'];
  if (asked !== undefined && asked !== '') return asked;
  if (process.platform === 'win32') return join(process.env['APPDATA'] ?? join(homedir(), 'AppData', 'Roaming'), 'hush', 'settings.json');
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'hush', 'settings.json');
  return join(process.env['XDG_CONFIG_HOME'] || join(homedir(), '.config'), 'hush', 'settings.json');
}

/** Checked in full, because a default that is skipped without a word would print loud at night. */
export function readSettings(path = settingsPath()): Settings {
  if (!existsSync(path)) return {};
  const wrong = (why: string): RefusedError => new RefusedError(`Your settings file ${path} ${why} Correct it, or start again with "hush config clear".`);
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw wrong(`cannot be read: ${error instanceof Error ? error.message : String(error)}.`);
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) throw wrong('is not a list of settings.');
  for (const [name, value] of Object.entries(data)) {
    const setting = SETTINGS[name];
    if (!setting) throw wrong(`has "${name}" in it, which Hush does not know.`);
    if (typeof value !== 'string') throw wrong(`has a value for "${name}" that is not text in quotes.`);
    try {
      setting.check(value, name);
    } catch (error) {
      if (error instanceof UsageError) throw wrong(`has a wrong value. ${error.message}`);
      throw error;
    }
  }
  return data as Settings;
}

export function writeSettings(settings: Settings, path = settingsPath()): void {
  // In the order they are explained in, whatever order they were set in.
  const ordered = Object.fromEntries(Object.keys(SETTINGS).flatMap((name) => (settings[name] === undefined ? [] : [[name, settings[name]]])));
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(ordered, null, 2)}\n`);
  } catch (error) {
    throw new RefusedError(`${path} cannot be written: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Names that say how to make a file quiet; the printer's address is not one of them. */
const HOW = Object.keys(SETTINGS).filter((name) => name !== 'printer');

/**
 * Fill in what the command line left open. Options that were typed always win, and so do the
 * ones that exclude a setting: an A/B test has no quiet hours, and a finish time replaces a
 * time budget. Own limits change the level they were set with, so a level typed on the command
 * line puts them aside: `--level silent` is silent, not silent with yesterday's faster travel.
 *
 * Returns what was taken from the file, for the report to say so.
 */
export function fillIn(args: ParsedArgs, settings: Settings): Record<string, string> {
  if (args.flags.has('no-settings')) return {};
  const typed = (name: string): boolean => args.values.has(name) || args.flags.has(name) || args.flags.has(`no-${name}`);
  const levelTyped = typed('level');
  const ab = typed('ab');
  const timed = typed('finish-by');
  const used: Record<string, string> = {};
  for (const name of HOW) {
    const value = settings[name];
    if (value === undefined || typed(name)) continue;
    if (OWN_OPTIONS.includes(name) && levelTyped) continue;
    if ((name === 'quiet-hours' || name === 'add-at-most') && ab) continue;
    if (name === 'add-at-most' && timed) continue;
    if (value === 'yes') args.flags.add(name);
    else if (value === 'no') args.flags.add(`no-${name}`);
    else args.values.set(name, value);
    used[name] = value;
  }
  return used;
}

/** "From your settings: level silent, quiet-hours 22:00-07:00 (hush config)", or nothing. */
export function usedText(used: Record<string, string>): string[] {
  const names = Object.entries(used).map(([name, value]) => `${name} ${value}`);
  return names.length === 0 ? [] : [`From your settings: ${names.join(', ')}. "hush config" shows and changes them.`];
}

/** The printer to talk to: the one typed, or the one in the settings. */
export function printerFrom(typed: string | undefined): string | undefined {
  return typed ?? readSettings()['printer'];
}

/** For a command that reads its own options: the same arguments, with the printer from the settings added when none was typed. */
export function withPrinter(argv: readonly string[], unless: readonly string[] = []): string[] {
  const has = (name: string): boolean => argv.some((arg) => arg === name || arg.startsWith(`${name}=`));
  if (['--printer', ...unless].some(has)) return [...argv];
  const printer = readSettings()['printer'];
  return printer === undefined ? [...argv] : [...argv, '--printer', printer];
}
