/**
 * The text of two config files: Hush's own `hush.cfg`, whose settings are filled in here, and the
 * printer's main config, which gets one include line. Nothing in this file talks to a printer.
 */

export type NightLevel = 'evening' | 'night' | 'silent';
export const NIGHT_LEVELS: readonly NightLevel[] = ['evening', 'night', 'silent'];

export interface NightHours {
  /** "22:00" on the printer owner's clock. */
  start: string;
  end: string;
  level: NightLevel;
}

export interface NightSettings {
  /** Null: the macros are there and nothing happens by the clock. */
  night: NightHours | null;
  /** Minutes to add to the printer's own clock. */
  clockOffset: number;
}

export const HUSH_CFG = 'hush.cfg';
/** The optional fan file. It calls macros of hush.cfg, so it cannot stay when hush.cfg goes. */
export const HUSH_FAN_CFG = 'hush_aux_fan.cfg';

const CLOCK = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/** Minutes after midnight, or null when the text is not a time of day. */
export function minuteOf(clock: string): number | null {
  const match = CLOCK.exec(clock.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function clockOf(minute: number): string {
  const m = ((minute % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Says what is wrong with a pair of times, or null when they are night hours. */
export function nightProblem(start: string, end: string): string | null {
  const from = minuteOf(start);
  const to = minuteOf(end);
  if (from === null || to === null) return 'Give both times as HH:MM, for example 22:00 and 07:00.';
  if (from === to) return 'Night hours cannot start and end at the same time.';
  return null;
}

const SETTING = {
  start: /^variable_night_start:.*$/m,
  end: /^variable_night_end:.*$/m,
  level: /^variable_night_level:.*$/m,
  offset: /^variable_clock_offset:.*$/m,
} as const;

/** `hush.cfg` with these settings in it. */
export function withSettings(cfg: string, { night, clockOffset }: NightSettings): string {
  const put = (text: string, line: RegExp, value: string): string => {
    const found = line.exec(text);
    if (!found) throw new Error('This hush.cfg has no night hours to set. It is from an older version of Hush.');
    return text.slice(0, found.index) + value + text.slice(found.index + found[0].length);
  };
  if (night) {
    const problem = nightProblem(night.start, night.end);
    if (problem !== null) throw new RangeError(problem);
  }
  const at = (clock: string | undefined): string => (clock === undefined ? "''" : `'${clockOf(minuteOf(clock) as number)}'`);
  let text = put(cfg, SETTING.start, `variable_night_start: ${at(night?.start)}`);
  text = put(text, SETTING.end, `variable_night_end: ${at(night?.end)}`);
  text = put(text, SETTING.level, `variable_night_level: '${night?.level ?? 'night'}'`);
  return put(text, SETTING.offset, `variable_clock_offset: ${Math.round(clockOffset)}`);
}

/** The settings in a `hush.cfg`, or null when it is not one that has them. */
export function settingsIn(cfg: string): NightSettings | null {
  const value = (line: RegExp): string | null => {
    const found = line.exec(cfg);
    return found ? found[0].slice(found[0].indexOf(':') + 1).trim().replace(/^'(.*)'$/, '$1') : null;
  };
  const start = value(SETTING.start);
  const end = value(SETTING.end);
  const level = value(SETTING.level);
  const offset = value(SETTING.offset);
  if (start === null || end === null || level === null || offset === null) return null;
  const known = NIGHT_LEVELS.find((l) => l === level);
  return {
    night: known !== undefined && nightProblem(start, end) === null ? { start, end, level: known } : null,
    clockOffset: Number.isFinite(Number(offset)) ? Number(offset) : 0,
  };
}

/** Two copies of `hush.cfg` that differ in nothing but the settings above. */
export function samePack(a: string, b: string): boolean {
  const plain: NightSettings = { night: null, clockOffset: 0 };
  if (settingsIn(a) === null || settingsIn(b) === null) return false;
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
