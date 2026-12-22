/**
 * Which layer a print is at, and how often it changes tools, for any moment of a plan.
 *
 * The segments of a plan say when the print is quiet, which can be one stretch for a whole
 * night. To say what the printer was doing when something was heard, a plan can also carry its
 * progress: a few points through which the layer number is interpolated. A list of every layer
 * would not fit a QR code; the points are chosen so that the layer read from them is as good as
 * the clock is, which after hours is not better than a layer or two anyway.
 */

import type { PlanStep, PlanTimeline } from './types.js';

/** Few enough that a link with them still makes a code a phone can scan. */
const MAX_STEPS = 40;

/**
 * The points for a print whose layers start at `layerStarts`, its tool changes at `toolChanges`,
 * all in seconds from print start. The last point is the end of the last layer.
 */
export function planProgress(layerStarts: readonly number[], end: number, toolChanges: readonly number[] = []): PlanStep[] {
  if (layerStarts.length === 0) return [];
  const starts = [...layerStarts, Math.max(end, layerStarts[layerStarts.length - 1]!)];
  const last = starts.length - 1;
  // Tools often change in one part of a print only, so the part begins and ends at a point of its own.
  const layerOf = (t: number): number => Math.max(0, starts.findIndex((s) => s > t) - 1);
  const edges = toolChanges.length > 0 ? [layerOf(Math.min(...toolChanges)), layerOf(Math.max(...toolChanges)) + 1] : [];
  let kept: number[] = [];
  for (let tolerance = 0.5; ; tolerance *= 1.5) {
    kept = [0];
    let from = 0;
    for (let to = 2; to <= last; to++) {
      // The furthest layer whose straight line from the last kept point still passes every layer between within the tolerance.
      let fits = true;
      for (let i = from + 1; i < to && fits; i++) {
        const layer = from + ((to - from) * (starts[i]! - starts[from]!)) / Math.max(1e-9, starts[to]! - starts[from]!);
        fits = Math.abs(layer - i) <= tolerance;
      }
      if (fits && !edges.includes(to - 1)) continue;
      from = to - 1;
      kept.push(from);
    }
    kept.push(last);
    if (kept.length <= MAX_STEPS) break;
  }
  return kept.map((index, i) => {
    const start = starts[index]!;
    const next = kept[i + 1] === undefined ? Infinity : starts[kept[i + 1]!]!;
    return { layer: index + 1, start, toolChanges: next === Infinity ? 0 : toolChanges.filter((t) => t >= start && t < next).length };
  });
}

/** How far a print may run from its predicted pace after one mark, as a share: the assumption the one-tap study uses. */
const PACE_ERROR = 0.03;
/** A mark is a tap: it can be a few seconds off, and a sound a second or two. */
const MARK_ERROR_SECONDS = 10;

export interface PlanPlace {
  state: 'heating' | 'printing' | 'over';
  /** The quiet level or "normal"; null when the clock is not good enough to tell it from what comes before or after, and outside the layers. */
  level: string | null;
  /** First and last layer it can have been, as the printer counts them. Null when the plan does not say. */
  layers: [number, number] | null;
  /** Seconds from one tool change to the next around then, on average. Null when there are none. */
  toolChangeEvery: number | null;
}

/** How far a moment of the plan can be off, seconds, when the nearest mark is `distance` seconds away. */
export function clockError(distance: number): number {
  return MARK_ERROR_SECONDS + PACE_ERROR * Math.abs(distance);
}

/** What the print was doing at `at` seconds of the plan, give or take `error` seconds. */
export function planPlace(plan: PlanTimeline, at: number, error: number): PlanPlace {
  const nothing = { level: null, layers: null, toolChangeEvery: null };
  const first = plan.firstLayerSeconds ?? plan.segments[0]?.start ?? 0;
  if (at + error < first) return { state: 'heating', ...nothing };
  if (at - error > plan.totalSeconds) return { state: 'over', ...nothing };
  const from = Math.max(first, at - error);
  const to = Math.min(plan.totalSeconds, at + error);
  const levels = new Set(plan.segments.filter((s) => s.start <= to && s.end >= from).map((s) => s.level));
  const steps = plan.progress ?? [];
  const lastLayer = steps.length > 0 ? steps[steps.length - 1]!.layer - 1 : 0;
  let layers: [number, number] | null = null;
  let toolChangeEvery: number | null = null;
  if (steps.length > 1) {
    const layerAt = (t: number): number => {
      const next = steps.findIndex((s) => s.start > t);
      if (next === 0) return 1;
      if (next < 0) return lastLayer;
      const a = steps[next - 1]!;
      const b = steps[next]!;
      return Math.min(lastLayer, Math.floor(a.layer + ((b.layer - a.layer) * (t - a.start)) / (b.start - a.start)));
    };
    layers = [layerAt(from), layerAt(to)];
    const i = steps.findIndex((s, k) => s.start <= at && (steps[k + 1]?.start ?? Infinity) > at);
    const step = steps[i];
    const next = steps[i + 1];
    if (step && next && step.toolChanges > 0) toolChangeEvery = (next.start - step.start) / step.toolChanges;
  }
  // Near the first layer or the end it can also have been heating, or over.
  const whole = at - error >= first && at + error <= plan.totalSeconds;
  return { state: 'printing', level: whole && levels.size === 1 ? [...levels][0]! : null, layers, toolChangeEvery };
}
