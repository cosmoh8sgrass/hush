import type { QuietWindow } from '@u1-hush/core';
import { localDayIndex, localDayStart } from './format';
import { windowOccurrences, type WindowOccurrence } from './timeline';

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
/** A print of a few minutes still gets an axis on which minutes can be told apart. */
const SHORTEST = 20 * MINUTE;

/** A stretch of real time drawn from left to right, in epoch milliseconds. */
export interface Axis {
  from: number;
  to: number;
}

interface FitOptions {
  startAt: number;
  /** Every finish that is drawn, and the finish-by time. */
  ends: readonly number[];
  windows: readonly QuietWindow[];
  utcOffsetMinutes: number;
  /** Shares of the width kept free at each side, for labels and handles. */
  left: number;
  right: number;
}

/** The time that `windows` cover first, at or after `startAt`. A window that is on right now counts from its beginning. */
export function nextOccurrence(window: QuietWindow, startAt: number, utcOffsetMinutes: number): WindowOccurrence | null {
  return windowOccurrences([window], startAt, startAt + (window.days ? 8 : 2) * DAY, utcOffsetMinutes)[0] ?? null;
}

/**
 * The next time each window covers, for the axis and its handles. Hours of some days only are left
 * out while they are still further off than the print and the hours before them.
 */
export function nearOccurrences(windows: readonly QuietWindow[], startAt: number, ends: readonly number[], utcOffsetMinutes: number): Array<WindowOccurrence | null> {
  const next = windows.map((window) => nextOccurrence(window, startAt, utcOffsetMinutes));
  const first = Math.min(...next.map((one) => one?.end ?? Infinity));
  const until = Math.max(startAt, first, ...ends);
  return next.map((one) => (one?.window.days && one.start > until ? null : one));
}

/** A time kept on the day another one is on, a step away from the midnight after it. */
export function keepDay(at: number, day: number, step: number, utcOffsetMinutes: number): number {
  const midnight = localDayStart(localDayIndex(day, utcOffsetMinutes), utcOffsetMinutes);
  return Math.min(midnight + DAY - step * MINUTE, Math.max(midnight, at));
}

/** An axis with the whole print on it, and the next occurrence of every quiet window, so that both ends of each can be dragged. */
export function fitAxis({ startAt, ends, windows, utcOffsetMinutes, left, right }: FitOptions): Axis {
  let from = startAt;
  let to = Math.max(startAt, ...ends);
  for (const next of nearOccurrences(windows, startAt, ends, utcOffsetMinutes)) {
    if (!next) continue;
    from = Math.min(from, next.start);
    to = Math.max(to, next.end);
  }
  const span = Math.max(SHORTEST, to - from);
  const full = span / (1 - left - right);
  return { from: from - full * left, to: from + span + full * right };
}

/** Where a time stands on the axis, 0 to 1 when it is on it. */
export function shareAt(axis: Axis, at: number): number {
  return (at - axis.from) / (axis.to - axis.from);
}

export function timeAt(axis: Axis, share: number): number {
  return axis.from + share * (axis.to - axis.from);
}

/** Minutes a handle moves in, coarser on a longer axis. */
export function stepOf(axis: Axis): number {
  const hours = (axis.to - axis.from) / (60 * MINUTE);
  return hours <= 3 ? 1 : hours <= 12 ? 5 : 15;
}

/** The nearest whole `step` minutes on the wall clock. */
export function snap(at: number, step: number, utcOffsetMinutes: number): number {
  const local = at + utcOffsetMinutes * MINUTE;
  return Math.round(local / (step * MINUTE)) * step * MINUTE - utcOffsetMinutes * MINUTE;
}

interface Span {
  start: number;
  end: number;
}

/** Move one end of a window, keeping it at least one step long and shorter than a day. */
export function moveEdge(occurrence: Span, edge: 'start' | 'end', to: number, step: number): Span {
  const least = step * MINUTE;
  const { start, end } = occurrence;
  return edge === 'start'
    ? { start: Math.min(end - least, Math.max(end - DAY + least, to)), end }
    : { start, end: Math.max(start + least, Math.min(start + DAY - least, to)) };
}

/**
 * Every span after the edge of one is moved. A span that touched that edge goes with it, so hours
 * that follow each other stay joined, unless nothing would be left of it.
 */
export function moveJoinedEdge(spans: ReadonlyArray<Span | null>, index: number, which: 'start' | 'end', to: number, step: number): Array<Span | null> {
  const span = spans[index];
  if (!span) return [...spans];
  const moved = moveEdge(span, which, to, step);
  const other = which === 'start' ? 'end' : 'start';
  return spans.map((each, i) => {
    if (i === index) return moved;
    if (!each || each[other] !== span[which]) return each;
    const joined = { ...each, [other]: moved[which] };
    return joined.end - joined.start >= step * MINUTE ? joined : each;
  });
}
