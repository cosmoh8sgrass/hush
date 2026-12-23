/**
 * Two measurements held against each other: did Silent take away more than
 * Night, is the printer louder without its top cover?
 *
 * The first question compares two differences. Each was measured inside one
 * recording, so the phone, the spot and the room have cancelled out of it.
 * The second compares two levels, and there everything that changed between
 * the recordings is still in the result. `MeasuredContrast` is the same for
 * both; what may be said about it is not.
 */

import type { ABResult } from './ab.js';
import { mean, welchInterval } from './stats.js';
import type { Figure } from './verdict.js';

export interface MeasuredContrast {
  /** Second minus first, dB. */
  db: number;
  ci95: [number, number];
  /** The interval leaves out zero. */
  apart: boolean;
}

const contrast = (db: number, low: number, high: number): MeasuredContrast => ({ db, ci95: [low, high], apart: low > 0 || high < 0 });

/**
 * The second figure minus the first. Negative: the second took away more.
 *
 * Two intervals that overlap do not mean "no difference", so they are not
 * held side by side but combined: the distances from each figure to its own
 * ends add up as squares (the square-and-add method, Howe 1974; Zou and
 * Donner 2008). It needs nothing but the two published intervals.
 */
export function contrastFigures(first: Figure, second: Figure): MeasuredContrast {
  const db = second.quietMinusNormalDb - first.quietMinusNormalDb;
  const down = Math.hypot(second.quietMinusNormalDb - second.ci95[0], first.ci95[1] - first.quietMinusNormalDb);
  const up = Math.hypot(second.ci95[1] - second.quietMinusNormalDb, first.quietMinusNormalDb - first.ci95[0]);
  return contrast(db, db - down, db + up);
}

/**
 * How much louder one kind of block was in the second recording, dB. The
 * interval comes from how much the blocks differ among themselves; it knows
 * nothing of a phone that was put down somewhere else. Null with fewer than
 * two blocks on a side.
 */
export function contrastLevels(first: ABResult, second: ABResult, quiet: boolean): MeasuredContrast | null {
  const [a, b] = [first, second].map((r) => r.blocks.filter((block) => block.used && block.quiet === quiet).map((block) => block.leqDb));
  if (a!.length < 2 || b!.length < 2) return null;
  const db = mean(b!) - mean(a!);
  const { halfWidth } = welchInterval(a!, b!);
  return contrast(db, db - halfWidth, db + halfWidth);
}
