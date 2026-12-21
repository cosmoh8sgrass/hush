import type { QuietPolicy } from '@u1-hush/core';
import type { QuietLevelId } from '../engine/types';
import { formatNumber } from './format';

export const QUIET_LEVELS: readonly QuietLevelId[] = ['evening', 'night', 'silent'];

interface LevelLook {
  name: string;
  summary: string;
  /** How many of the three bars in the level mark are lit. Fewer bars, quieter. */
  bars: 1 | 2 | 3;
}

/**
 * Names and one-line descriptions are page copy. The numbers a level caps are never
 * written here: they are read from the engine's `LEVELS` table.
 */
export const LEVEL_LOOK: Record<QuietLevelId, LevelLook> = {
  evening: {
    name: 'Evening',
    summary: 'A light touch. Slower travel and gentler tool changes while people are still up.',
    bars: 3,
  },
  night: {
    name: 'Night',
    summary: 'For while the house sleeps. Uses the Z acceleration Snapmaker recommends against the thump.',
    bars: 2,
  },
  silent: {
    name: 'Silent',
    summary: 'The most careful setting, and the slowest. For a printer near where you sleep.',
    bars: 1,
  },
};

function isQuietLevel(id: string): id is QuietLevelId {
  return id === 'evening' || id === 'night' || id === 'silent';
}

/** Display name for a level id from a report or a plan. */
export function levelName(id: string, policy?: QuietPolicy | null): string {
  if (id === 'normal') return 'Normal';
  if (policy && policy.id === id && policy.label !== '') return policy.label;
  if (isQuietLevel(id)) return LEVEL_LOOK[id].name;
  return id;
}

/** CSS class suffix that carries the level's colour: one hue per level, everywhere. */
export function levelKey(id: string): 'normal' | QuietLevelId | 'custom' {
  if (id === 'normal') return 'normal';
  return isQuietLevel(id) ? id : 'custom';
}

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
  { key: 'partFanMax', label: 'Part fan', unit: '', hint: 'Ceiling for part cooling' },
];

/** One cell of the caps table. `null` in a policy means the file is left as sliced. */
export function formatCap(policy: QuietPolicy, row: CapRow): string {
  const value = policy[row.key];
  if (value === null || typeof value !== 'number') return 'as sliced';
  if (row.key === 'auxFanMax' || row.key === 'partFanMax') {
    return value <= 0 ? 'off' : `≤ ${Math.round(value * 100)} %`;
  }
  return formatNumber(value);
}
