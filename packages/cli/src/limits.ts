import { LEVELS, ownLimits, readBands } from '@u1-hush/core';
import type { HushOptions, LimitChanges, QuietLevelId, SpeedBand } from '@u1-hush/core';
import type { ParsedArgs } from './args.js';
import { UsageError } from './errors.js';

export const LEVEL_IDS = Object.keys(LEVELS).filter((id) => id !== 'normal');

export function parseLevel(text: string, option: string): QuietLevelId {
  if (!LEVEL_IDS.includes(text)) throw new UsageError(`${option} "${text}" is not a level. Use evening, night or silent.`);
  return text as QuietLevelId;
}

interface LimitOption {
  key: Exclude<keyof LimitChanges, 'avoidSpeeds'>;
  /** Lowest and highest value to type, and what it is called in a message. */
  min: number;
  max: number;
  unit: string;
}

/** Each sets one number of the level. The bounds catch a slip of the finger; the engine has its own. */
export const LIMIT_OPTIONS: Readonly<Record<string, LimitOption>> = {
  travel: { key: 'travelSpeed', min: 20, max: 500, unit: 'mm/s' },
  'print-speed': { key: 'printSpeed', min: 10, max: 500, unit: 'mm/s' },
  accel: { key: 'accel', min: 200, max: 20000, unit: 'mm/s²' },
  'aux-fan': { key: 'auxFanMax', min: 0, max: 100, unit: '%' },
  'part-fan': { key: 'partFanMax', min: 0, max: 100, unit: '%' },
  'cover-fan': { key: 'coverFanMax', min: 0, max: 100, unit: '%' },
};

/** One of the numbers above as typed, in the engine's units. `null` leaves it as sliced. */
export function limitValue(name: string, text: string, option = `--${name}`): number | null {
  if (text === 'sliced') return null;
  const { min, max, unit } = LIMIT_OPTIONS[name] as LimitOption;
  const value = Number(text.replace(/\s*%$/, ''));
  if (text.trim() === '' || !(value >= min && value <= max)) {
    throw new UsageError(`${option} "${text}" is out of range. Use ${min} to ${max} ${unit}, or "sliced" to leave it as the slicer set it.`);
  }
  return unit === '%' ? value / 100 : value;
}

/** Speeds this printer is loud at, as typed: "120-180" or "120-180,280-320". "none" for none. */
export function avoidedSpeeds(text: string, option = '--avoid'): SpeedBand[] {
  if (text.trim() === 'none') return [];
  const bands = readBands(text);
  if (bands === null) throw new UsageError(`${option} "${text}" is not a range of speeds. Write the slower one first, from 20 to 500 mm/s: 120-180, or several: 120-180,280-320.`);
  return bands;
}

/** Own limits: every option that changes a number of the level. */
export const OWN_OPTIONS: readonly string[] = [...Object.keys(LIMIT_OPTIONS), 'avoid'];

/** The level to use: a built-in one, or one with the owner's own numbers in it. */
export function levelFrom(args: ParsedArgs, fallback: QuietLevelId = 'night'): HushOptions['level'] {
  const level = parseLevel(args.values.get('level') ?? fallback, '--level');
  const changes: LimitChanges = {};
  for (const [name, { key }] of Object.entries(LIMIT_OPTIONS)) {
    const text = args.values.get(name);
    if (text !== undefined) changes[key] = limitValue(name, text);
  }
  const avoid = avoidedSpeeds(args.values.get('avoid') ?? 'none');
  if (avoid.length > 0) changes.avoidSpeeds = avoid;
  return Object.keys(changes).length === 0 ? level : ownLimits(level, changes);
}
