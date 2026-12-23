/** Which seconds of a layer go into a video of it. */
import { TRACE_STRIDE, type MotionTrace } from '@u1-hush/sim';
import { SIDES, type Side, type TracePair } from './clip';
import { moveCount, moveIndexAt } from './motion';

/** The slower side gets this long at most, seconds. */
export const LONGEST = 12;
/** The finished race stays this long, so that a reader can take in both times. */
export const HOLD_SECONDS = 1.5;

export interface Stretch {
  /** Seconds of each trace: where its part begins and ends. */
  from: Record<Side, number>;
  to: Record<Side, number>;
  /** Until the slower side is through, and the hold after it. */
  seconds: number;
  /** A short layer is shown more than once. */
  rounds: number;
}

const startOf = (trace: MotionTrace, move: number): number => (move < moveCount(trace) ? (trace.moves[move * TRACE_STRIDE] as number) : trace.duration);

/**
 * The same moves on both sides, from where the sliced side stands at `at` on, so that the video is
 * a fair race: whoever is through first was faster over one path. Near the end of a layer it
 * begins earlier, so that it is not a second long.
 */
export function stretchOf(pair: TracePair, at: number): Stretch {
  const { before, after } = pair;
  const count = moveCount(after);
  const alike = count === moveCount(before);
  const last = alike && at < before.duration ? Math.max(0, moveIndexAt(before, at)) : 0;
  const first = Math.min(last, Math.max(0, moveIndexAt(after, after.duration - LONGEST)));
  const from = { before: startOf(before, first), after: startOf(after, first) };
  let to = { before: before.duration, after: after.duration };
  if (after.duration - from.after > LONGEST || before.duration - from.before > LONGEST) {
    // Both stop at the end of the same move. Where one move or a wait fills the whole time, both run for that time.
    const end = alike ? moveIndexAt(after, from.after + LONGEST) : 0;
    to = end > first ? { before: startOf(before, end), after: startOf(after, end) } : { before: from.before + LONGEST, after: from.after + LONGEST };
    for (const side of SIDES) to[side] = Math.min(to[side], from[side] + LONGEST, pair[side].duration);
  }
  const seconds = Math.max(to.before - from.before, to.after - from.after) + HOLD_SECONDS;
  return { from, to, seconds, rounds: Math.max(1, Math.round(LONGEST / seconds)) };
}

/** Whether nothing of the layer is left out. */
export const isWhole = (pair: TracePair, { from, to }: Stretch): boolean => SIDES.every((side) => from[side] <= pair[side].duration * 0.01 && to[side] >= pair[side].duration * 0.99);
