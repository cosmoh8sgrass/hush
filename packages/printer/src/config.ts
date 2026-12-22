/**
 * The text of two config files: Hush's own `hush.cfg`, whose settings are filled in here, and the
 * printer's main config, which gets one include line. Nothing in this file talks to a printer.
 */

import { formatSchedule, parseSchedule, spanProblem } from './schedule.js';

export interface HushSettings {
  /** Night hours as `parseSchedule` reads them. Null: the macros are there and nothing happens by the clock. */
  hours: string | null;
  /** Minutes to add to the printer's own clock. */
  clockOffset: number;
}

export const HUSH_CFG = 'hush.cfg';
/** The optional fan file. It calls macros of hush.cfg, so it cannot stay when hush.cfg goes. */
export const HUSH_FAN_CFG = 'hush_aux_fan.cfg';

const SETTING = {
  hours: /^variable_night_hours:.*$/m,
  offset: /^variable_clock_offset:.*$/m,
} as const;

/** What the settings were called while a printer had one pair of times for every day. */
const OLD_SETTING = {
  start: /^variable_night_start:.*$/m,
  end: /^variable_night_end:.*$/m,
  level: /^variable_night_level:.*$/m,
} as const;

/** `hush.cfg` with these settings in it. */
export function withSettings(cfg: string, { hours, clockOffset }: HushSettings): string {
  const put = (text: string, line: RegExp, value: string): string => {
    const found = line.exec(text);
    if (!found) throw new Error('This hush.cfg has no night hours to set. It is from an older version of Hush.');
    return text.slice(0, found.index) + value + text.slice(found.index + found[0].length);
  };
  const kept = hours === null ? '' : formatSchedule(parseSchedule(hours));
  const text = put(cfg, SETTING.hours, `variable_night_hours: '${kept}'`);
  return put(text, SETTING.offset, `variable_clock_offset: ${Math.round(clockOffset)}`);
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
  const hours = value(SETTING.hours);
  if (hours !== null) return { hours: readHours(hours), clockOffset };
  const [start, end, level] = [value(OLD_SETTING.start), value(OLD_SETTING.end), value(OLD_SETTING.level)];
  return start === null || end === null || level === null ? null : { hours: oldHours(start, end, level), clockOffset };
}

/** Two copies of `hush.cfg` that differ in nothing but the settings above. */
export function samePack(a: string, b: string): boolean {
  const plain: HushSettings = { hours: null, clockOffset: 0 };
  if (!SETTING.hours.test(a) || !SETTING.hours.test(b)) return false;
  return withSettings(a, plain).replaceAll('\r\n', '\n') === withSettings(b, plain).replaceAll('\r\n', '\n');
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
