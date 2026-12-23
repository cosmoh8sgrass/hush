import { bandsText, OWN_LIMITS, type QuietPolicy } from '@u1-hush/core';
import type { QuietLevelId } from '../engine/types';
import { formatNumber } from './format';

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

/** Display name for a level id from a report or a plan. */
export function levelName(id: string): string {
  // A test print that tried several, as the meter's result code names it.
  if (id.includes('+')) return id.split('+').map(levelName).join(', ');
  if (id === 'normal') return 'Normal';
  if (id === OWN_LIMITS) return 'Own limits';
  return isQuietLevel(id) ? LEVEL_LOOK[id].name : id;
}

/** CSS class suffix that carries the level's colour: one hue per level, everywhere. */
export function levelKey(id: string): 'normal' | QuietLevelId | 'own' {
  if (id === 'normal') return 'normal';
  return isQuietLevel(id) ? id : 'own';
}

/** The numbers of a policy in one line, without those left as sliced. */
export function limitsLine(policy: QuietPolicy): string {
  const parts: string[] = [];
  if (policy.travelSpeed !== null) parts.push(`travel ${formatNumber(policy.travelSpeed)} mm/s`);
  if (policy.printSpeed !== null) parts.push(`print ${formatNumber(policy.printSpeed)} mm/s`);
  if (policy.accel !== null) parts.push(`acceleration ${formatNumber(policy.accel)} mm/s²`);
  if (policy.avoidSpeeds?.length) parts.push(`out of ${bandsText(policy.avoidSpeeds)} mm/s`);
  if (policy.auxFanMax !== null) parts.push(`auxiliary fan ${percent(policy.auxFanMax)}`);
  if (policy.partFanMax !== null) parts.push(`part fan ${percent(policy.partFanMax)}`);
  if (policy.coverFanMax !== null) parts.push(`top cover fan ${percent(policy.coverFanMax)}`);
  return parts.length === 0 ? 'nothing limited' : parts.join(', ');
}

const percent = (share: number): string => (share <= 0 ? 'off' : `${Math.round(share * 100)} %`);

export interface CapRow {
  key: keyof QuietPolicy;
  label: string;
  unit: string;
  hint: string;
}

export const CAP_ROWS: readonly CapRow[] = [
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
];

/** One cell of the caps table. `null` in a policy means the file is left as sliced. */
export function formatCap(policy: QuietPolicy, row: CapRow): string {
  const value = policy[row.key];
  if (value === null || typeof value !== 'number') return 'as sliced';
  if (row.key === 'coverFanMax') return value <= 0 ? 'off' : `${Math.round(value * 100)} %`;
  if (row.key === 'auxFanMax' || row.key === 'partFanMax') {
    return value <= 0 ? 'off' : `≤ ${Math.round(value * 100)} %`;
  }
  return formatNumber(value);
}
