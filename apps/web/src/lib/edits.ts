import { STOCK } from '@u1-hush/core';
import type { LineEdit } from '../engine';
import { formatNumber } from './format';

export type EditKind = 'speed' | 'softness' | 'bed' | 'tool' | 'fan' | 'light' | 'screen';

export const EDIT_NAMES: Record<EditKind, string> = {
  speed: 'Speed',
  softness: 'Softer starts',
  bed: 'Bed',
  tool: 'Tool changes',
  fan: 'Fans',
  light: 'Light',
  screen: 'Screen',
};

export interface EditWords {
  kind: EditKind;
  words: string;
}

const wordOf = (line: string | null, key: string): number | null => {
  const found = line?.match(new RegExp(`(?:^|\\s)${key}=?\\s*(\\d*\\.?\\d+)`, 'i'));
  return found ? Number(found[1]) : null;
};

/** Corner speeds are small enough for a tenth to matter. */
const tidy = (value: number): string => (value < 10 ? String(Math.round(value * 10) / 10) : formatNumber(value));

/** A changed line in words: what it does now, and from what. */
export function editWords({ sliced, quiet, slicedFeed }: LineEdit): EditWords {
  const command = quiet.trim().split(/\s/, 1)[0]?.toUpperCase() ?? '';
  const change = (key: string, unit: string, scale = 1, before = wordOf(sliced, key)): string => {
    const now = tidy((wordOf(quiet, key) ?? 0) * scale);
    const was = before === null ? null : tidy(before * scale);
    const text = was === null || was === now ? now : `${was} → ${now}`;
    return unit ? `${text} ${unit}` : text;
  };

  if (/^G0*[0-3]$/.test(command)) {
    const now = wordOf(quiet, 'F');
    if (slicedFeed !== null && now !== null && now >= slicedFeed) return { kind: 'speed', words: `Its own speed again, ${formatNumber(now / 60)} mm/s` };
    return { kind: 'speed', words: `Speed ${change('F', 'mm/s', 1 / 60, slicedFeed)}` };
  }
  switch (command) {
    case 'SET_VELOCITY_LIMIT':
      if (wordOf(quiet, 'ACCEL') !== null) return { kind: 'softness', words: `Acceleration ${change('ACCEL', 'mm/s²')}` };
      if (wordOf(quiet, 'SQUARE_CORNER_VELOCITY') !== null) return { kind: 'softness', words: `Speed through corners ${change('SQUARE_CORNER_VELOCITY', 'mm/s')}` };
      if (wordOf(quiet, 'VELOCITY') !== null) return { kind: 'tool', words: `Top speed ${change('VELOCITY', 'mm/s')}, ${(wordOf(quiet, 'VELOCITY') ?? 0) < STOCK.maxVelocity ? 'for the tool change' : 'as before it'}` };
      return { kind: 'softness', words: 'Smoothing kept in proportion' };
    case 'M204':
      return { kind: 'softness', words: 'Acceleration lowered' };
    case 'SET_MAX_Z_ACCEL':
      return { kind: 'bed', words: `Bed acceleration ${change('A', 'mm/s²')}` };
    case 'SET_MAX_Z_VELOCITY':
      return { kind: 'bed', words: `Bed speed ${change('V', 'mm/s')}` };
    case 'M106':
      return { kind: 'fan', words: `${wordOf(quiet, 'P') === 2 ? 'Side fan' : 'Part fan'} ${change('S', '%', 100 / 255)}` };
    case 'SET_PURIFIER_MODE':
      return { kind: 'fan', words: `Top cover fan ${change('FAN_SPEED', '%', 100)}` };
    case 'SET_LED':
      return { kind: 'light', words: wordOf(quiet, 'WHITE') === 0 ? 'Chamber light off' : 'Chamber light on again' };
    default:
      return { kind: 'screen', words: 'Progress and time left on the screen' };
  }
}
