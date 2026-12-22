/** The owner's marks as a clock: recording time for a moment of the plan, and back. */

import type { SyncPoint } from './types.js';

export interface PlanClock {
  /** Seconds of the recording at a moment of the plan. */
  recordingAt(planSeconds: number): number;
  /** Seconds of the plan at a moment of the recording. */
  planAt(recordingSeconds: number): number;
}

/**
 * Straight lines between neighbouring marks, and beyond them the average pace of all of them, or
 * the plan's own pace when there is one mark. Null when two marks are out of order or imply a
 * pace outside `paceRange`, which a print does not do: then a mark is wrong and no time in
 * between can be trusted.
 */
export function clockFromMarks(marks: readonly SyncPoint[], paceRange: readonly [number, number]): PlanClock | null {
  const sorted = marks.slice().sort((a, b) => a.planSeconds - b.planSeconds);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (!first || !last) return null;
  const paceBetween = (a: SyncPoint, b: SyncPoint): number => (b.recordingSeconds - a.recordingSeconds) / (b.planSeconds - a.planSeconds);
  for (let i = 1; i < sorted.length; i++) {
    const pace = paceBetween(sorted[i - 1]!, sorted[i]!);
    if (!(pace >= paceRange[0] && pace <= paceRange[1])) return null;
  }
  const average = sorted.length > 1 ? paceBetween(first, last) : 1;
  /** The mark before a moment, and the pace from there on. */
  const leg = (key: keyof SyncPoint, value: number): { from: SyncPoint; pace: number } => {
    if (value <= first[key]) return { from: first, pace: average };
    const next = sorted.findIndex((m) => m[key] > value);
    if (next < 0) return { from: last, pace: average };
    return { from: sorted[next - 1]!, pace: paceBetween(sorted[next - 1]!, sorted[next]!) };
  };
  return {
    recordingAt(planSeconds) {
      const { from, pace } = leg('planSeconds', planSeconds);
      return from.recordingSeconds + pace * (planSeconds - from.planSeconds);
    },
    planAt(recordingSeconds) {
      const { from, pace } = leg('recordingSeconds', recordingSeconds);
      return from.planSeconds + (recordingSeconds - from.recordingSeconds) / pace;
    },
  };
}
