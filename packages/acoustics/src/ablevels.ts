/**
 * Which level is enough? A test print can try several quiet levels in turn (Hush's `abLevels`).
 * Every quiet block is held against the normal blocks next to it, which cancels a room that
 * drifts, and the levels are then compared by those differences.
 *
 * Each level has only about four blocks, too few to know their scatter from. The scatter comes
 * from what the layers happen to be, not from the level, so it is taken from all of them
 * together. Two levels next to each other share a normal block; that makes the true interval
 * between them a little narrower than the one given.
 */
import { AUDIBLE_DIFFERENCE_DB, type ABResult } from './ab.js';
import { mean, studentTQuantile } from './stats.js';

/** Fewer blocks of a level than this say nothing about it. */
export const MIN_BLOCKS_OF_A_LEVEL = 3;

export interface LevelChange {
  /** Quiet minus normal, or the quieter level minus the other, dB. Negative: quieter. */
  db: number;
  ci95: [number, number];
}

export interface LevelResult extends LevelChange {
  level: string;
  blocks: number;
}

export interface LevelsResult {
  /** In the order asked for, those with too few blocks left out. */
  levels: LevelResult[];
  /** Levels of the plan with too few blocks heard. */
  missing: string[];
  /**
   * The first level that is shown to be quieter than normal printing, and that no later one is
   * shown to beat by something a person would hear, as an index into `levels`. Null when there is none.
   */
  enough: number | null;
  /** Each later level against that one. */
  further: LevelChange[];
}

/** `order`: from the level that costs the least time to the one that costs the most. Null unless the print tried several and the meter could compare them. */
export function compareLevels(result: ABResult, order: readonly string[]): LevelsResult | null {
  const names = [...new Set(result.blocks.filter((b) => b.quiet).map((b) => b.level))].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  if (names.length < 2) return null;
  const samples = names.map((level) => result.quietDifferences.filter((b) => b.level === level).map((b) => 0 - b.differenceDb));
  const known = names.flatMap((level, i) => {
    const values = samples[i] as number[];
    return values.length >= MIN_BLOCKS_OF_A_LEVEL ? [{ level, values, mean: mean(values) }] : [];
  });
  const missing = names.filter((name) => !known.some(({ level }) => level === name));
  if (known.length < 2) return null;

  const df = known.reduce((sum, { values }) => sum + values.length - 1, 0);
  const squares = known.reduce((sum, { values, mean: m }) => sum + values.reduce((s, v) => s + (v - m) * (v - m), 0), 0);
  const reach = studentTQuantile(0.975, df) * Math.sqrt(squares / df);
  const change = (db: number, share: number): LevelChange => ({ db, ci95: [db - reach * Math.sqrt(share), db + reach * Math.sqrt(share)] });

  const levels = known.map(({ level, values, mean: m }): LevelResult => ({ level, blocks: values.length, ...change(m, 1 / values.length) }));
  const against = (a: number, b: number): LevelChange => change(levels[b]!.db - levels[a]!.db, 1 / levels[a]!.blocks + 1 / levels[b]!.blocks);
  const quieter = ({ db, ci95 }: LevelChange): boolean => ci95[1] < 0 && db <= -AUDIBLE_DIFFERENCE_DB;

  const beaten = (a: number): boolean => levels.some((_, b) => b > a && quieter(against(a, b)));
  const enough = levels.findIndex((level, i) => quieter(level) && !beaten(i));
  if (enough < 0) return { levels, missing, enough: null, further: [] };
  return { levels, missing, enough, further: levels.slice(enough + 1).map((_, i) => against(enough, enough + 1 + i)) };
}
