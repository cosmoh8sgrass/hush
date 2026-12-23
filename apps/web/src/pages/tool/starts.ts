import type { Preview } from '@u1-hush/core';
import type { EngineOptions } from '../../engine';
import { nextOccurrence, snap } from '../../lib/axis';
import { shownDelay } from './answer';

/** What a print that starts at `at` costs. Times in epoch milliseconds. */
export interface StartChoice {
  at: number;
  done: number;
  /** Seconds longer than as sliced, to the minute the clock shows. */
  added: number;
  /** Late for the time it must be done by. */
  late: boolean;
}

const MINUTE = 60_000;
export const START_STEP = 15;
const A_DAY = (24 * 60) / START_STEP;

/** Every quarter of an hour from now on, for a day. Null while the times are not known. */
export function startChoices(planAt: (startAt: number) => Preview | null, now: number, utcOffsetMinutes: number): StartChoice[] | null {
  const nearest = snap(now, START_STEP, utcOffsetMinutes);
  const first = nearest >= now ? nearest : nearest + START_STEP * MINUTE;
  const choices: StartChoice[] = [];
  for (let i = 0; i < A_DAY; i++) {
    const at = first + i * START_STEP * MINUTE;
    const preview = planAt(at);
    if (!preview) return null;
    choices.push({ at, done: at + preview.after * 1000, added: shownDelay(preview, at), late: preview.deadlineMet === false });
  }
  return choices;
}

const FEW_MINUTES = 5;
const MOST_IN_A_ROW = 8;

/**
 * When the quiet hours that a start falls into are over, on a round five minutes and past the
 * margin, so that nothing of the print is slowed. Null for a start outside them.
 */
export function quietOver({ quietHours = [], startAt = 0, utcOffsetMinutes = 0, marginMinutes = 0 }: EngineOptions): number | null {
  const margin = marginMinutes * MINUTE;
  let at = startAt;
  // Hours can follow each other: a softer evening, then the night.
  for (let i = 0; i < MOST_IN_A_ROW; i++) {
    const inside = quietHours.map((window) => nextOccurrence(window, at, utcOffsetMinutes)).find((next) => next && next.start - margin <= at);
    if (!inside) break;
    at = inside.end + margin;
  }
  if (at === startAt) return null;
  const nearest = snap(at, FEW_MINUTES, utcOffsetMinutes);
  return nearest >= at ? nearest : nearest + FEW_MINUTES * MINUTE;
}

export interface FreeStarts {
  from: number;
  to: number;
}

/** Stretches of starts that cost no time at all. */
export function freeStarts(choices: readonly StartChoice[]): FreeStarts[] {
  const free: FreeStarts[] = [];
  let open = false;
  for (const { at, added, late } of choices) {
    const last = free[free.length - 1];
    if (added > 0 || late) open = false;
    else if (open && last) last.to = at;
    else {
      free.push({ from: at, to: at });
      open = true;
    }
  }
  return free;
}
