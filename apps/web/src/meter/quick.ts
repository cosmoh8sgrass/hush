/**
 * The quick test's running order: listen, ask for the switch, wait for it to take hold, listen
 * again, eight times. Pure, so that the times it writes down are covered by tests.
 */
import { QUICK_SETTLE_SECONDS, QUICK_STRETCHES, type Stretch } from '@u1-hush/acoustics';
import { LEVELS, STOCK } from '@u1-hush/core';
import type { QuietLevelId } from '../engine/types';

/** Lowest top speed worth typing by hand, mm/s: the printer's own nozzle wipe runs at 166.7 (firmware/README.md, "Levels"). */
const TOP_SPEED_FLOOR = 170;

/** How the owner switches: with Hush's macros on the printer, or with a stock command. */
export type SwitchWay = 'macros' | 'stock';

export interface SwitchCommands {
  quiet: string;
  normal: string;
}

export function switchCommands(way: SwitchWay, level: QuietLevelId): SwitchCommands {
  if (way === 'macros') return { quiet: `HUSH LEVEL=${level}`, normal: 'HUSH_OFF' };
  return { quiet: `SET_VELOCITY_LIMIT VELOCITY=${topSpeed(level)}`, normal: `SET_VELOCITY_LIMIT VELOCITY=${STOCK.maxVelocity}` };
}

/** What the result calls the quiet side: the level, or only the speed that was typed. */
export function quietName(way: SwitchWay, level: QuietLevelId): string {
  return way === 'macros' ? level : `${topSpeed(level)} mm/s`;
}

export function topSpeed(level: QuietLevelId): number {
  return Math.max(TOP_SPEED_FLOOR, LEVELS[level].travelSpeed ?? STOCK.maxVelocity);
}

export interface QuickRun {
  /** Listened to so far, in epoch milliseconds. Normal and quiet take turns, normal first. */
  done: Stretch[];
  /** The owner's tap, in epoch milliseconds, or null while the printer still has to be switched. */
  switchedAt: number | null;
}

export const QUICK_START: QuickRun = { done: [], switchedAt: null };

export type QuickEvent =
  | { type: 'switched'; at: number }
  | { type: 'tick'; at: number; listenSeconds: number }
  /** Something else made a noise, or the phone stopped listening: do this stretch once more. */
  | { type: 'again' }
  /** The phone lies somewhere else now. */
  | { type: 'moved' }
  | { type: 'reset' };

export const isComplete = (run: QuickRun): boolean => run.done.length >= QUICK_STRETCHES;
export const nextIsQuiet = (run: QuickRun): boolean => run.done.length % 2 === 1;

export type QuickPhase = { phase: 'switch' } | { phase: 'settle'; left: number } | { phase: 'listen'; left: number } | { phase: 'complete' };

export function quickPhase(run: QuickRun, now: number, listenSeconds: number): QuickPhase {
  if (isComplete(run)) return { phase: 'complete' };
  if (run.switchedAt === null) return { phase: 'switch' };
  const since = Math.max(0, now - run.switchedAt) / 1000;
  if (since < QUICK_SETTLE_SECONDS) return { phase: 'settle', left: QUICK_SETTLE_SECONDS - since };
  return { phase: 'listen', left: Math.max(0, QUICK_SETTLE_SECONDS + listenSeconds - since) };
}

export function quickReducer(run: QuickRun, event: QuickEvent): QuickRun {
  switch (event.type) {
    case 'reset':
      return QUICK_START;
    case 'switched':
      return run.switchedAt === null && !isComplete(run) ? { ...run, switchedAt: event.at } : run;
    case 'again':
      // While waiting or listening it is this stretch; at the next switch it is the one that has just ended.
      if (run.switchedAt !== null) return { ...run, switchedAt: null };
      return { done: run.done.slice(0, -1), switchedAt: null };
    case 'moved':
      // Only neighbours heard from one place are compared. An even number before the move leaves an even
      // number after it, and with that all eight stretches still make the four pairs a figure needs.
      return { done: run.done.slice(0, run.done.length - (run.done.length % 2)), switchedAt: null };
    case 'tick': {
      if (run.switchedAt === null) return run;
      const start = run.switchedAt + 1000 * QUICK_SETTLE_SECONDS;
      const end = start + 1000 * event.listenSeconds;
      // The times are the planned ones, not the tick's: a busy phone must not make a stretch longer.
      return event.at < end ? run : { done: [...run.done, { quiet: nextIsQuiet(run), start, end }], switchedAt: null };
    }
  }
}

/** The stretches in seconds of a recording that began at `startedAt`. */
export function inRecording(done: readonly Stretch[], startedAt: number): Stretch[] {
  const seconds = (at: number): number => Math.max(0, (at - startedAt) / 1000);
  return done.map((s) => ({ quiet: s.quiet, start: seconds(s.start), end: seconds(s.end) }));
}
