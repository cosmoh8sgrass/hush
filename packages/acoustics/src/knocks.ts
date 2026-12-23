/**
 * Knocks a minute, normal against quiet.
 *
 * Counted block by block and compared pair by pair, as the level is, so the interval covers how
 * much blocks differ in what they print. Two counts, because one alone can mislead: a knock is
 * found by how far it stands above the sound around it, and in quiet printing there is less sound
 * around it. The same knock can go unnoticed at full speed and stand out at Night. The second
 * count therefore holds both conditions to one line: the loudness from which a knock stands out
 * in normal printing.
 */

import type { ABResult } from './ab.js';
import { flagOutliers, toAnalysisSeries, traceImpulses } from './frames.js';
import { detectImpulses } from './impulses.js';
import { percentileLevel } from './levels.js';
import { mean, meanInterval, median } from './stats.js';
import type { Impulse, LevelTrace } from './types.js';

/** What `detectImpulses` asks of a knock by default. */
const STANDS_OUT_DB = 6;
/** Fewer knocks than this have no typical one. */
const MIN_FOR_TYPICAL = 5;

export interface KnockRate {
  /** All that stood out from the sound around them. */
  perMinute: number;
  count: number;
  /** Those loud enough to stand out in normal printing as well. */
  loudPerMinute: number;
  /** Level of the typical one, dBFS(A). Null with fewer than five. */
  typicalPeakDb: number | null;
}

export interface KnockComparison {
  normal: KnockRate;
  quiet: KnockRate;
  /** Quiet minus normal, knocks a minute, with the 95 % interval. Null when there are too few blocks for one. */
  difference: { perMinute: number; ci95: [number, number] } | null;
  /** The same for the loud ones. */
  loudDifference: { perMinute: number; ci95: [number, number] } | null;
}

interface BlockCount {
  quiet: boolean;
  minutes: number;
  all: Impulse[];
  loud: number;
}

/** Null when the trace has no fast frames to find knocks in, or the result has no blocks. */
export function compareKnocks(trace: LevelTrace, result: ABResult): KnockComparison | null {
  const impulses = traceImpulses(trace);
  if (!impulses || !result.normal || !result.quiet || !result.difference) return null;
  const guard = result.settings.guardSeconds;
  const series = toAnalysisSeries(trace);
  // A vacuum cleaner or a conversation is not the printer knocking.
  const { sustained } = flagOutliers(series);

  const normalFrames: number[] = [];
  const blocks = result.blocks.map((b): BlockCount | null => {
    if (!b.used) return null;
    const from = b.startSeconds + guard;
    const to = b.endSeconds - guard;
    let seconds = 0;
    for (let i = Math.ceil(from / series.dt); (i + 1) * series.dt <= to && i < series.values.length; i++) {
      if (!sustained[i] && series.values[i] === series.values[i]) seconds += series.dt;
    }
    if (!b.quiet) {
      for (let i = Math.ceil(from / trace.frameSeconds); (i + 1) * trace.frameSeconds <= to; i++) {
        const v = trace.levels[i];
        if (v !== undefined && v === v) normalFrames.push(v);
      }
    }
    const all = impulses.filter((k) => k.timeSeconds >= from && k.timeSeconds < to && !sustained[Math.floor(k.timeSeconds / series.dt)]);
    return { quiet: b.quiet, minutes: seconds / 60, all, loud: 0 };
  });
  const line = percentileLevel(normalFrames, 50) + STANDS_OUT_DB;
  for (const b of blocks) if (b) b.loud = b.all.filter((k) => k.peakDb >= line).length;

  const rate = (quiet: boolean): KnockRate => {
    const own = blocks.filter((b): b is BlockCount => b !== null && b.quiet === quiet);
    const minutes = own.reduce((t, b) => t + b.minutes, 0);
    const all = own.flatMap((b) => b.all);
    return {
      perMinute: all.length / minutes,
      count: all.length,
      loudPerMinute: own.reduce((n, b) => n + b.loud, 0) / minutes,
      typicalPeakDb: all.length >= MIN_FOR_TYPICAL ? median(all.map((k) => k.peakDb)) : null,
    };
  };
  const compare = (count: (b: BlockCount) => number): KnockComparison['difference'] => {
    const pairs: number[] = [];
    for (let i = 1; i < blocks.length; i++) {
      const [a, b] = [blocks[i - 1], blocks[i]];
      if (!a || !b || a.quiet === b.quiet || !(a.minutes > 0) || !(b.minutes > 0)) continue;
      const change = count(b) / b.minutes - count(a) / a.minutes;
      pairs.push(b.quiet ? change : -change);
    }
    if (pairs.length < 2) return null;
    const { ci95 } = meanInterval(pairs, result.difference!.n);
    return { perMinute: mean(pairs), ci95 };
  };
  return { normal: rate(false), quiet: rate(true), difference: compare((b) => b.all.length), loudDifference: compare((b) => b.loud) };
}

/** The live counter looks back this far. */
const LIVE_SECONDS = 60;

/** Counts the knocks of the last minute while a measurement runs. */
export class KnockCounter {
  private readonly levels: number[] = [];
  private readonly keep: number;
  private readonly warmUp: number;

  constructor(private readonly frameSeconds: number) {
    // The detector needs the two seconds before a knock to know what it stands on.
    this.warmUp = Math.round(2 / frameSeconds);
    this.keep = Math.round(LIVE_SECONDS / frameSeconds) + this.warmUp;
  }

  push(levelDb: number): void {
    this.levels.push(levelDb);
    if (this.levels.length > this.keep) this.levels.shift();
  }

  /** Knocks in the last minute, or since the start when that is shorter. */
  count(): number {
    const from = Math.max(0, this.levels.length - this.keep + this.warmUp) * this.frameSeconds;
    return detectImpulses(this.levels, this.frameSeconds).filter((k) => k.timeSeconds >= from).length;
  }
}
