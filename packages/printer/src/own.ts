/**
 * An owner's own limits, the level called `own`. In `hush.cfg` they are one line, for example
 * `variable_own: {'base': 'night', 'velocity': 250}`, and the names are those of its level table.
 */

export type BuiltInLevel = 'evening' | 'night' | 'silent';
export const BUILT_IN_LEVELS: readonly BuiltInLevel[] = ['evening', 'night', 'silent'];

export type LimitName = 'velocity' | 'accel' | 'corner' | 'z_velocity' | 'z_accel' | 'aux_fan' | 'cover_fan';

export type OwnLimits = {
  /** The level that gives every number left out. */
  base: BuiltInLevel;
} & Partial<Record<LimitName, number>>;

interface LimitRange {
  min: number;
  max: number;
  unit: string;
  words: string;
}

/**
 * What can be typed. The lowest speeds are `min_velocity` and `min_z_velocity` of hush.cfg, which the
 * firmware's own nozzle wipe and homing need. The highest are what the firmware starts a print
 * with, above which a ceiling does nothing.
 */
export const LIMIT_RANGES: Readonly<Record<LimitName, LimitRange>> = {
  velocity: { min: 170, max: 500, unit: 'mm/s', words: 'top speed' },
  accel: { min: 500, max: 20000, unit: 'mm/s²', words: 'acceleration' },
  corner: { min: 1, max: 8, unit: 'mm/s', words: 'corner speed' },
  z_velocity: { min: 10, max: 30, unit: 'mm/s', words: 'bed speed' },
  z_accel: { min: 100, max: 500, unit: 'mm/s²', words: 'bed acceleration' },
  aux_fan: { min: 0, max: 100, unit: '%', words: 'auxiliary fan' },
  cover_fan: { min: 0, max: 100, unit: '%', words: 'top cover fan' },
};
export const LIMIT_NAMES = Object.keys(LIMIT_RANGES) as LimitName[];

/** Own limits from the state of the macros or from the settings line. Null when no number is among them. */
export function ownFrom(value: unknown): OwnLimits | null {
  if (typeof value !== 'object' || value === null) return null;
  const given = value as Record<string, unknown>;
  const own: OwnLimits = { base: BUILT_IN_LEVELS.find((level) => level === given['base']) ?? 'night' };
  for (const name of LIMIT_NAMES) {
    const number = given[name];
    if (typeof number === 'number' && Number.isFinite(number)) own[name] = number;
  }
  return LIMIT_NAMES.some((name) => own[name] !== undefined) ? own : null;
}

/** Reads the value of `variable_own`. */
export function parseOwn(text: string): OwnLimits | null {
  const given: Record<string, unknown> = {};
  for (const [, name = '', word, number] of text.matchAll(/['"](\w+)['"]\s*:\s*(?:['"](\w+)['"]|(\d+(?:\.\d+)?))/g)) {
    given[name] = number === undefined ? word : Number(number);
  }
  return ownFrom(given);
}

/** The value of `variable_own`. */
export function formatOwn(own: OwnLimits | null): string {
  if (own === null) return '{}';
  const numbers = LIMIT_NAMES.flatMap((name) => (own[name] === undefined ? [] : [`'${name}': ${own[name]}`]));
  return `{${[`'base': '${own.base}'`, ...numbers].join(', ')}}`;
}

/** Says what is wrong with own limits, or null. */
export function ownProblem(own: OwnLimits): string | null {
  for (const name of LIMIT_NAMES) {
    const { min, max, unit, words } = LIMIT_RANGES[name];
    const number = own[name];
    if (number !== undefined && !(number >= min && number <= max)) return `The ${words} goes from ${min} to ${max} ${unit}.`;
  }
  return LIMIT_NAMES.some((name) => own[name] !== undefined) ? null : 'Give at least one limit of your own, for example a top speed.';
}

/** "250 mm/s top speed, 3000 mm/s² acceleration, top cover fan at 20 %, the rest as night". */
export function ownWords(own: OwnLimits): string {
  const numbers = LIMIT_NAMES.flatMap((name) => {
    const { unit, words } = LIMIT_RANGES[name];
    return own[name] === undefined ? [] : [unit === '%' ? `${words} at ${own[name]} %` : `${own[name]} ${unit} ${words}`];
  });
  return `${numbers.join(', ')}, the rest as ${own.base}`;
}
