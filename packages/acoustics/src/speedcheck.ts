/**
 * The speed check: the printer moves its empty toolhead at one speed after another, standing still
 * in between, and the meter says how loud each was.
 *
 * Finding it. The plan says when the head moves and when it stands still. The recording is searched
 * for the place where that pattern fits, by the correlation between the level and "moves" or "stands
 * still". Nobody has to tap. Slow moves can be as quiet as standing still, so only steps from 160 mm/s
 * up count for the search. The printer's clock and the phone's agree to far better than a frame over
 * four minutes, so there is one unknown, the start.
 *
 * Reading it. Every step is driven twice, the second time in the reverse order. A noise from outside
 * makes one of the two louder, never quieter, so where they disagree the quieter one stands and the
 * step is marked.
 */
import { leq } from './levels.js';
import { median } from './stats.js';
import type { LevelTrace, PlanSegment, PlanTimeline } from './types.js';

/** Speeds the search relies on, mm/s. */
const HEARD_FROM = 160;
/** Left out at both ends of every stretch: the meter's own frames, and the sound dying away. */
const EDGE_SECONDS = 0.3;
/** Below this the pattern is not there. The best of 600 made-up recordings of ordinary printing reached 0.39, and in a loud room the right place is still found at 0.43. */
const MIN_FIT = 0.5;
/** While the check still runs, its pattern fits almost as well one step too early. A step and its pause take 7 s, so a find that ends this close to the end of the recording is not one yet. */
const AFTER_SECONDS = 10;
/** Limits below this make a print so much longer that Hush does not offer them, mm/s. */
const SLOWEST_PICK = 100;
/** Two runs of one step further apart than this did not hear the same thing, dB. */
const DISAGREE_DB = 4;
/** A slower speed counts as a loud one when a faster one is quieter by this much, dB. */
const LOUDER_DB = 1.5;
/** About half as loud. */
const HALF_AS_LOUD_DB = 10;

export interface CheckedStep {
  /** mm/s, or mm/s². */
  value: number;
  /** Level while it moved, dBFS(A), with what the room and the standing printer add. */
  db: number;
  /** The two runs did not agree, and the quieter one was taken. */
  unsure: boolean;
  /** How far apart the two runs were, dB. Null when only one was heard. */
  apartDb: number | null;
}

export interface SpeedCheckResult {
  /** Where in the recording the check begins, seconds. */
  offsetSeconds: number;
  /** How well the pattern fits there, at most 1. */
  fit: number;
  /** The printer standing still, dBFS(A). */
  stillDb: number;
  /** From slow to fast. A step that was not heard whole is missing. */
  speeds: CheckedStep[];
  /** From hard to soft. */
  accels: CheckedStep[];
  /** Speeds that are louder than a faster one, with the slowest speed above them that is quieter. */
  loud: { speed: number; fasterQuieter: number; byDb: number }[];
  /** The fastest speed that is about half as loud as the fastest one, or the best there is from 100 mm/s up. Null when none is clearly quieter. */
  pick: { speed: number; dropDb: number; half: boolean } | null;
  /** Steps with no level, because the phone did not listen while they ran, mm/s and mm/s². */
  missed: { speeds: number[]; accels: number[] };
  /** The microphone was overloaded while the check ran. */
  clipped: boolean;
  /** The phone was moved while it ran. */
  moved: boolean;
}

const numberIn = (level: string, kind: string): number | null => (level.startsWith(`${kind}-`) ? Number(level.slice(kind.length + 1)) : null);

/** Whether a plan is a speed check and not a print. */
export const isSpeedCheck = (plan: PlanTimeline): boolean => plan.segments.some((s) => numberIn(s.level, 'speed') !== null);

/** The start that fits best, looking at every frame. Null when the recording is shorter than the check. */
function findStart(trace: LevelTrace, plan: PlanTimeline): { frame: number; fit: number } | null {
  const { levels, frameSeconds: dt } = trace;
  const n = levels.length;
  const sums = [new Float64Array(n + 1), new Float64Array(n + 1), new Float64Array(n + 1)] as const;
  for (let i = 0; i < n; i++) {
    const v = levels[i]!;
    const there = v === v;
    sums[0][i + 1] = sums[0][i]! + (there ? 1 : 0);
    sums[1][i + 1] = sums[1][i]! + (there ? v : 0);
    sums[2][i + 1] = sums[2][i]! + (there ? v * v : 0);
  }
  const used = plan.segments
    .filter(({ level, quiet }) => quiet || (numberIn(level, 'speed') ?? 0) >= HEARD_FROM || numberIn(level, 'accel') !== null)
    .map(({ quiet, start, end }) => ({ quiet, from: Math.ceil((start + EDGE_SECONDS) / dt), to: Math.floor((end - EDGE_SECONDS) / dt) }))
    .filter(({ from, to }) => to > from);
  const length = Math.max(...used.map(({ to }) => to));
  let best: { frame: number; fit: number } | null = null;
  for (let frame = 0; frame + length <= n; frame++) {
    const still = [0, 0, 0];
    const moving = [0, 0, 0];
    for (const { quiet, from, to } of used) {
      const side = quiet ? still : moving;
      for (let k = 0; k < 3; k++) side[k]! += sums[k]![frame + to]! - sums[k]![frame + from]!;
    }
    const all = still[0]! + moving[0]!;
    // A recording with holes in it cannot show the pattern.
    if (still[0]! === 0 || moving[0]! === 0 || all < 0.7 * used.reduce((t, { from, to }) => t + to - from, 0)) continue;
    const share = moving[0]! / all;
    const mean = (still[1]! + moving[1]!) / all;
    const spread = (still[2]! + moving[2]!) / all - mean * mean;
    const fit = spread > 1e-9 ? ((moving[1]! / moving[0]! - still[1]! / still[0]!) * Math.sqrt(share * (1 - share))) / Math.sqrt(spread) : 0;
    if (best === null || fit > best.fit) best = { frame, fit };
  }
  return best;
}

/** What a recording says about the speeds of this printer. Null when the check is not in it, or not whole, or ended less than 10 s ago. */
export function readSpeedCheck(trace: LevelTrace, plan: PlanTimeline): SpeedCheckResult | null {
  const start = findStart(trace, plan);
  if (start === null || start.fit < MIN_FIT) return null;
  const { levels, frameSeconds: dt } = trace;
  const offsetSeconds = start.frame * dt;
  if (offsetSeconds + plan.totalSeconds + AFTER_SECONDS > levels.length * dt) return null;
  const levelOf = ({ start: from, end: to }: PlanSegment): number | null => {
    const frames = levels.subarray(start.frame + Math.ceil((from + EDGE_SECONDS) / dt), start.frame + Math.floor((to - EDGE_SECONDS) / dt));
    const heard = frames.reduce((t, v) => t + (v === v ? 1 : 0), 0);
    return heard >= 0.8 * frames.length && heard > 0 ? leq(frames) : null;
  };
  const steps = (kind: string): CheckedStep[] => {
    const runs = new Map<number, number[]>();
    for (const segment of plan.segments) {
      const value = numberIn(segment.level, kind);
      const db = value === null ? null : levelOf(segment);
      if (value !== null && db !== null) runs.set(value, [...(runs.get(value) ?? []), db]);
    }
    return [...runs].map(([value, dbs]) => {
      const unsure = Math.max(...dbs) - Math.min(...dbs) > DISAGREE_DB;
      return { value, unsure, db: unsure ? Math.min(...dbs) : leq(Float32Array.from(dbs)), apartDb: dbs.length > 1 ? Math.max(...dbs) - Math.min(...dbs) : null };
    });
  };
  const speeds = steps('speed').sort((a, b) => a.value - b.value);
  const accels = steps('accel').sort((a, b) => b.value - a.value);
  const missed = (kind: string, heard: readonly CheckedStep[]): number[] =>
    [...new Set(plan.segments.flatMap(({ level }) => numberIn(level, kind) ?? []))].filter((value) => !heard.some((step) => step.value === value));
  const top = speeds.at(-1);
  if (top === undefined) return null;

  const loud = speeds.flatMap((slow) => {
    const quieter = speeds.find((fast) => fast.value > slow.value && fast.db <= slow.db - LOUDER_DB);
    return quieter === undefined || slow.unsure ? [] : [{ speed: slow.value, fasterQuieter: quieter.value, byDb: slow.db - quieter.db }];
  });
  const drop = (step: CheckedStep): number => top.db - step.db;
  const offered = speeds.filter((step) => step.value >= SLOWEST_PICK);
  const half = offered.filter((step) => drop(step) >= HALF_AS_LOUD_DB).at(-1);
  // Where the room or the fans hide the rest: the fastest of those within 1 dB of the quietest.
  const least = Math.min(...offered.map((step) => step.db));
  const best = half ?? offered.filter((step) => step.db <= least + 1).at(-1) ?? top;
  const ends = offsetSeconds + plan.totalSeconds;
  const during = (at: number): boolean => at >= offsetSeconds && at <= ends;
  return {
    offsetSeconds,
    fit: start.fit,
    stillDb: median(plan.segments.filter((s) => s.quiet).flatMap((s) => levelOf(s) ?? [])),
    speeds,
    accels,
    loud,
    pick: drop(best) >= 3 ? { speed: best.value, dropDb: drop(best), half: half !== undefined } : null,
    missed: { speeds: missed('speed', speeds), accels: missed('accel', accels) },
    clipped: trace.clippedSeconds?.some(during) ?? false,
    moved: trace.moves?.some(({ atSeconds }) => during(atSeconds)) ?? false,
  };
}
