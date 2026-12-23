/**
 * The text of two config files: Hush's own `hush.cfg`, whose settings are filled in here, and the
 * printer's main config, which gets one include line. Nothing in this file talks to a printer.
 */

import { formatOwn, parseOwn, type OwnLimits } from './own.js';
import { formatSchedule, parseSchedule, spanProblem } from './schedule.js';

export interface HushSettings {
  /** Night hours as `parseSchedule` reads them. Null: the macros are there and nothing happens by the clock. */
  hours: string | null;
  /** Minutes to add to the printer's own clock. */
  clockOffset: number;
  /** The numbers of the level called own. Null: there is no such level on this printer. */
  own: OwnLimits | null;
  /** The chamber light goes off while a print runs quiet. */
  lightOff: boolean;
}

/** How `hush.cfg` ships. */
export const NO_SETTINGS: HushSettings = { hours: null, clockOffset: 0, own: null, lightOff: false };

export const HUSH_CFG = 'hush.cfg';
/** The optional fan file. It calls macros of hush.cfg, so it cannot stay when hush.cfg goes. */
export const HUSH_FAN_CFG = 'hush_aux_fan.cfg';

const SETTING = {
  hours: /^variable_night_hours:.*$/m,
  offset: /^variable_clock_offset:.*$/m,
  // Written by hand it may go over several lines, like the level table above it.
  own: /^variable_own:[^\r\n]*(?:\r?\n[ \t]+\S[^\r\n]*)*/m,
  light: /^variable_light_off:.*$/m,
} as const;

/** What the settings were called while a printer had one pair of times for every day. */
const OLD_SETTING = {
  start: /^variable_night_start:.*$/m,
  end: /^variable_night_end:.*$/m,
  level: /^variable_night_level:.*$/m,
} as const;

/** `hush.cfg` with these settings in it. */
export function withSettings(cfg: string, { hours, clockOffset, own, lightOff }: HushSettings): string {
  const put = (text: string, line: RegExp, value: string): string => {
    const found = line.exec(text);
    if (!found) throw new Error('This hush.cfg does not have every setting. It is from an older version of Hush.');
    return text.slice(0, found.index) + value + text.slice(found.index + found[0].length);
  };
  const kept = hours === null ? '' : formatSchedule(parseSchedule(hours));
  let text = put(cfg, SETTING.hours, `variable_night_hours: '${kept}'`);
  text = put(text, SETTING.offset, `variable_clock_offset: ${Math.round(clockOffset)}`);
  text = put(text, SETTING.own, `variable_own: ${formatOwn(own)}`);
  return put(text, SETTING.light, `variable_light_off: ${lightOff ? 'True' : 'False'}`);
}

/** The rest of what hush.cfg offers its owner to edit. The defaults of these have never changed. */
const BY_HAND = ['default_level', 'min_velocity', 'min_z_velocity', 'min_accel', 'min_z_accel', 'service_zone_y', 'keep', 'poll_seconds'].map((name) => new RegExp(`^variable_${name}:.*$`, 'm'));

/** The table of levels, which goes over several lines. */
const LEVELS = /^variable_levels:[^\r\n]*(?:\r?\n[ \t]+\S[^\r\n]*)*/m;

/** The table without its layout, and without the fan of the top cover, which the first versions did not have. */
const levelsOf = (cfg: string): string => (LEVELS.exec(cfg)?.[0] ?? '').replace(/,\s*'cover_fan':\s*\d+/g, '').replace(/\s+/g, '');

/** This version's `hush.cfg` with what the owner had edited by hand in the one on the printer. */
export function withEdits(pack: string, theirs: string): string {
  const newline = pack.includes('\r\n') ? '\r\n' : '\n';
  const take = (text: string, line: RegExp): string => {
    const edited = line.exec(theirs)?.[0].replace(/\r?\n/g, newline);
    return edited === undefined ? text : text.replace(line, () => edited);
  };
  const text = BY_HAND.reduce(take, pack);
  return levelsOf(theirs) === '' || levelsOf(theirs) === levelsOf(pack) ? text : take(text, LEVELS);
}

/** Night hours in the text of the macros, or null when there are none or they cannot be read. */
export function readHours(text: string): string | null {
  try {
    return formatSchedule(parseSchedule(text));
  } catch {
    return null;
  }
}

/** Night hours from the times of an older hush.cfg. */
export function oldHours(start: string, end: string, level: string): string | null {
  return spanProblem(start, end) === null ? readHours(`${start}-${end}=${level}`) : null;
}

/** The settings in a `hush.cfg`, or null when it is not one that has them. */
export function settingsIn(cfg: string): HushSettings | null {
  const value = (line: RegExp): string | null => {
    const found = line.exec(cfg);
    return found ? found[0].slice(found[0].indexOf(':') + 1).trim().replace(/^'(.*)'$/, '$1') : null;
  };
  const offset = value(SETTING.offset);
  if (offset === null) return null;
  const clockOffset = Number.isFinite(Number(offset)) ? Number(offset) : 0;
  const rest = { clockOffset, own: parseOwn(SETTING.own.exec(cfg)?.[0] ?? ''), lightOff: value(SETTING.light) === 'True' };
  const hours = value(SETTING.hours);
  if (hours !== null) return { hours: readHours(hours), ...rest };
  const [start, end, level] = [value(OLD_SETTING.start), value(OLD_SETTING.end), value(OLD_SETTING.level)];
  return start === null || end === null || level === null ? null : { hours: oldHours(start, end, level), ...rest };
}

/** Two copies of `hush.cfg` that differ in nothing but the settings above. */
export function samePack(a: string, b: string): boolean {
  if (![a, b].every((cfg) => Object.values(SETTING).every((line) => line.test(cfg)))) return false;
  return withSettings(a, NO_SETTINGS).replaceAll('\r\n', '\n') === withSettings(b, NO_SETTINGS).replaceAll('\r\n', '\n');
}

function includeOf(file: string): RegExp {
  return new RegExp(`^\\[include\\s+(\\./)?${file.replaceAll('.', '\\.')}\\s*\\]`);
}

export function includes(mainConfig: string, file: string): boolean {
  return mainConfig.split(/\r?\n/).some((line) => includeOf(file).test(line));
}

/**
 * The printer's main config with `[include hush.cfg]` in it.
 *
 * The line goes below the last include that stands before the first section, which on the U1 is
 * `[include fluidd.cfg]` on line 1. Klipper reads a file from the top, so there the macros of
 * fluidd.cfg are already defined and everything the owner set further down still wins.
 */
export function withInclude(mainConfig: string): string {
  if (includes(mainConfig, HUSH_CFG)) return mainConfig;
  const newline = mainConfig.includes('\r\n') ? '\r\n' : '\n';
  const lines = mainConfig.split(/\r?\n/);
  let at = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    if (/^\[include\s/.test(line)) at = i + 1;
    else if (/^\[/.test(line)) break;
  }
  lines.splice(at, 0, `[include ${HUSH_CFG}]`);
  return lines.join(newline);
}

/** The main config without Hush's include lines. Every other byte stays. */
export function withoutInclude(mainConfig: string): string {
  return mainConfig
    .split(/(?<=\n)/)
    .filter((line) => !includeOf(HUSH_CFG).test(line) && !includeOf(HUSH_FAN_CFG).test(line))
    .join('');
}
