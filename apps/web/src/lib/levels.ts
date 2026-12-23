import { bandsText, OWN_LIMITS, type QuietPolicy } from '@u1-hush/core';
import type { QuietLevelId } from '../engine/types';
import { formatNumber, formatPercent } from './format';

export const QUIET_LEVELS: readonly QuietLevelId[] = ['evening', 'night', 'silent'];

interface LevelLook {
  name: string;
  /** How many of the three bars in the level mark are lit. Fewer bars, quieter. */
  bars: 1 | 2 | 3;
}

/**
 * Only the name and the mark are page copy. What a level is for and the numbers it caps
 * are read from the engine's `LEVELS` table, so the page cannot drift from the engine.
 */
export const LEVEL_LOOK: Record<QuietLevelId, LevelLook> = {
  evening: { name: 'Evening', bars: 3 },
  night: { name: 'Night', bars: 2 },
  silent: { name: 'Silent', bars: 1 },
};

function isQuietLevel(id: string): id is QuietLevelId {
  return id === 'evening' || id === 'night' || id === 'silent';
}

/** What is said about levels. `CommonTexts` has it in other languages too. */
export const LEVEL_WORDS = {
  normal: 'Normal',
  own: 'Own limits',
  asSliced: 'as sliced',
  off: 'off',
  atMost: (share: string) => `≤ ${share}`,
  /** The numbers of a policy, one by one. */
  travel: (speed: string) => `travel ${speed} mm/s`,
  print: (speed: string) => `print ${speed} mm/s`,
  accel: (accel: string) => `acceleration ${accel} mm/s²`,
  avoid: (bands: string) => `out of ${bands} mm/s`,
  auxFan: (share: string) => `auxiliary fan ${share}`,
  partFan: (share: string) => `part fan ${share}`,
  coverFan: (share: string) => `top cover fan ${share}`,
  and: ', ',
  nothing: 'nothing limited',
};

export interface LevelTexts {
  levels: typeof LEVEL_WORDS;
  format: { number: (value: number) => string; percent: (percent: number) => string; bands: typeof bandsText };
}
const ENGLISH: LevelTexts = { levels: LEVEL_WORDS, format: { number: formatNumber, percent: formatPercent, bands: bandsText } };

/** Display name for a level id from a report or a plan. */
export function levelNameIn(words: Pick<typeof LEVEL_WORDS, 'normal' | 'own' | 'and'>, id: string): string {
  // A test print that tried several, as the meter's result code names it.
  if (id.includes('+')) return id.split('+').map((each) => levelNameIn(words, each)).join(words.and);
  if (id === 'normal') return words.normal;
  if (id === OWN_LIMITS) return words.own;
  return isQuietLevel(id) ? LEVEL_LOOK[id].name : id;
}
export const levelName = (id: string): string => levelNameIn(LEVEL_WORDS, id);

/** CSS class suffix that carries the level's colour: one hue per level, everywhere. */
export function levelKey(id: string): 'normal' | QuietLevelId | 'own' {
  if (id === 'normal') return 'normal';
  return isQuietLevel(id) ? id : 'own';
}

const shareText = (share: number, { levels, format }: LevelTexts): string => (share <= 0 ? levels.off : format.percent(Math.round(share * 100)));

/** The numbers of a policy in one line, without those left as sliced. */
export function limitsLine(policy: QuietPolicy, texts: LevelTexts = ENGLISH): string {
  const { levels: t, format } = texts;
  const parts: string[] = [];
  if (policy.travelSpeed !== null) parts.push(t.travel(format.number(policy.travelSpeed)));
  if (policy.printSpeed !== null) parts.push(t.print(format.number(policy.printSpeed)));
  if (policy.accel !== null) parts.push(t.accel(format.number(policy.accel)));
  if (policy.avoidSpeeds?.length) parts.push(t.avoid(format.bands(policy.avoidSpeeds)));
  if (policy.auxFanMax !== null) parts.push(t.auxFan(shareText(policy.auxFanMax, texts)));
  if (policy.partFanMax !== null) parts.push(t.partFan(shareText(policy.partFanMax, texts)));
  if (policy.coverFanMax !== null) parts.push(t.coverFan(shareText(policy.coverFanMax, texts)));
  return parts.length === 0 ? t.nothing : parts.join(t.and);
}

export interface CapRow {
  key: keyof QuietPolicy;
  label: string;
  unit: string;
  hint: string;
}

export const CAP_ROWS = [
  { key: 'travelSpeed', label: 'Travel speed', unit: 'mm/s', hint: 'Moves that do not extrude' },
  { key: 'printSpeed', label: 'Print speed', unit: 'mm/s', hint: 'Moves that extrude' },
  { key: 'accel', label: 'XY acceleration', unit: 'mm/s²', hint: 'How hard the toolhead starts and stops' },
  { key: 'squareCornerVelocity', label: 'Corner speed', unit: 'mm/s', hint: 'Speed carried through a sharp corner' },
  { key: 'zAccel', label: 'Z acceleration', unit: 'mm/s²', hint: 'How hard the bed reverses on a Z-hop' },
  { key: 'zVelocity', label: 'Z speed', unit: 'mm/s', hint: 'Bed speed on a Z-hop' },
  { key: 'dockSpeed', label: 'Dock travel speed', unit: 'mm/s', hint: 'Toolhead speed around a tool change' },
  { key: 'auxFanMax', label: 'Auxiliary fan', unit: '', hint: 'Ceiling for the cavity fan' },
  { key: 'coverFanMax', label: 'Top cover fan', unit: '', hint: 'Its lowest speed; the printer still turns it up when the chamber gets warm' },
  { key: 'partFanMax', label: 'Part fan', unit: '', hint: 'Ceiling for part cooling' },
] as const satisfies readonly CapRow[];

/** One cell of the caps table. `null` in a policy means the file is left as sliced. */
export function formatCap(policy: QuietPolicy, row: Pick<CapRow, 'key'>, texts: LevelTexts = ENGLISH): string {
  const value = policy[row.key];
  if (value === null || typeof value !== 'number') return texts.levels.asSliced;
  if (row.key === 'coverFanMax') return shareText(value, texts);
  if (row.key === 'auxFanMax' || row.key === 'partFanMax') return value <= 0 ? texts.levels.off : texts.levels.atMost(shareText(value, texts));
  return texts.format.number(value);
}
