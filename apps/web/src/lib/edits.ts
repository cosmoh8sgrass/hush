import { STOCK } from '@u1-hush/core';
import type { LineEdit } from '../engine';
import { ENGLISH, type ToolWords } from '../i18n/tool';

export type EditKind = 'speed' | 'softness' | 'bed' | 'tool' | 'fan' | 'light' | 'screen';

export interface EditWords {
  kind: EditKind;
  words: string;
}

const wordOf = (line: string | null, key: string): number | null => {
  const found = line?.match(new RegExp(`(?:^|\\s)${key}=?\\s*(\\d*\\.?\\d+)`, 'i'));
  return found ? Number(found[1]) : null;
};

/** A changed line in words: what it does now, and from what. */
export function editWords({ sliced, quiet, slicedFeed }: LineEdit, { lines: { edit: t }, format }: Pick<ToolWords, 'lines' | 'format'> = ENGLISH): EditWords {
  const command = quiet.trim().split(/\s/, 1)[0]?.toUpperCase() ?? '';
  /** Corner speeds are small enough for a tenth to matter. */
  const tidy = (value: number): string => (value < 10 ? format.decimal(value, Number.isInteger(Math.round(value * 10) / 10) ? 0 : 1) : format.number(value));
  const change = (key: string, unit: string, scale = 1, before = wordOf(sliced, key)): string => {
    const now = tidy((wordOf(quiet, key) ?? 0) * scale);
    const was = before === null ? null : tidy(before * scale);
    return `${was === null || was === now ? now : `${was} → ${now}`} ${unit}`;
  };

  if (/^G0*[0-3]$/.test(command)) {
    const now = wordOf(quiet, 'F');
    if (slicedFeed !== null && now !== null && now >= slicedFeed) return { kind: 'speed', words: t.ownSpeed(format.number(now / 60)) };
    return { kind: 'speed', words: t.speed(change('F', 'mm/s', 1 / 60, slicedFeed)) };
  }
  switch (command) {
    case 'SET_VELOCITY_LIMIT': {
      if (wordOf(quiet, 'ACCEL') !== null) return { kind: 'softness', words: t.accel(change('ACCEL', 'mm/s²')) };
      if (wordOf(quiet, 'SQUARE_CORNER_VELOCITY') !== null) return { kind: 'softness', words: t.corners(change('SQUARE_CORNER_VELOCITY', 'mm/s')) };
      const top = wordOf(quiet, 'VELOCITY');
      if (top !== null) return { kind: 'tool', words: (top < STOCK.maxVelocity ? t.topForToolChange : t.topAsBefore)(change('VELOCITY', 'mm/s')) };
      return { kind: 'softness', words: t.smoothing };
    }
    case 'M204':
      return { kind: 'softness', words: t.accelLowered };
    case 'SET_MAX_Z_ACCEL':
      return { kind: 'bed', words: t.bedAccel(change('A', 'mm/s²')) };
    case 'SET_MAX_Z_VELOCITY':
      return { kind: 'bed', words: t.bedSpeed(change('V', 'mm/s')) };
    case 'M106':
      return { kind: 'fan', words: (wordOf(quiet, 'P') === 2 ? t.sideFan : t.partFan)(change('S', '%', 100 / 255)) };
    case 'SET_PURIFIER_MODE':
      return { kind: 'fan', words: t.coverFan(change('FAN_SPEED', '%', 100)) };
    case 'SET_LED':
      return { kind: 'light', words: wordOf(quiet, 'WHITE') === 0 ? t.lightOff : t.lightOn };
    default:
      return { kind: 'screen', words: t.progress };
  }
}
