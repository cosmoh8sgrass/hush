/**
 * Two speed checks of one printer, before and after something was changed: a mat, other feet, a
 * paver, grease. The printer drives the same moves both times, so with the phone left where it lay
 * the levels of each step can be held against each other.
 *
 * What the printer adds while it stands still, and the room, is taken off first, so a fan that runs
 * in one check only does not count. A step that is hardly above that says nothing and is left out.
 * How sure the result is follows from the two runs of every step: they are the same move minutes
 * apart, so the distance between them is what chance does.
 */
import type { CheckedStep, SpeedCheckResult } from './speedcheck.js';
import { mean, studentTQuantile } from './stats.js';

/** Less than this above the printer standing still, half of what was heard is not the move, dB. */
const CLEAR_DB = 3;
/** Fewer steps than this are not the printer, only some speeds of it. */
const MIN_STEPS = 5;

export interface StepChange {
  /** mm/s, or mm/s². */
  value: number;
  /** The move alone, without the printer standing still, dBFS(A). */
  first: number;
  second: number;
  /** The second minus the first, dB. Negative: quieter now. */
  db: number;
  /** More than chance does to any one of the steps. */
  clear: boolean;
}

export interface SpeedContrast {
  /** Over all steps, the second minus the first, dB. */
  db: number;
  ci95: [number, number];
  speeds: StepChange[];
  accels: StepChange[];
  /** The printer standing still, the second minus the first, dB. */
  stillDb: number;
}

/** The move alone, and how much a small error of what was heard grows in it. Null when the printer standing still covers it. */
function ownLevel({ db, unsure }: CheckedStep, stillDb: number): { db: number; grows: number } | null {
  if (unsure || db - stillDb < CLEAR_DB) return null;
  const own = 10 ** (db / 10) - 10 ** (stillDb / 10);
  return { db: 10 * Math.log10(own), grows: 10 ** (db / 10) / own };
}

type Heard = Omit<StepChange, 'clear'> & { grows: number };

function changes(first: readonly CheckedStep[], firstStill: number, second: readonly CheckedStep[], secondStill: number): Heard[] {
  return first.flatMap((a) => {
    const b = second.find(({ value }) => value === a.value);
    const [was, is] = [ownLevel(a, firstStill), b ? ownLevel(b, secondStill) : null];
    return was === null || is === null ? [] : [{ value: a.value, first: was.db, second: is.db, db: is.db - was.db, grows: Math.hypot(was.grows, is.grows) }];
  });
}

/** Null when too few steps were heard clearly in both. */
export function contrastSpeedChecks(first: SpeedCheckResult, second: SpeedCheckResult): SpeedContrast | null {
  const speeds = changes(first.speeds, first.stillDb, second.speeds, second.stillDb);
  const accels = changes(first.accels, first.stillDb, second.accels, second.stillDb);
  const all = [...speeds, ...accels];
  const apart = [first, second].flatMap(({ speeds: s, accels: a }) => [...s, ...a]).flatMap(({ unsure, apartDb }) => (unsure || apartDb === null ? [] : [apartDb]));
  if (all.length < MIN_STEPS || apart.length < MIN_STEPS) return null;
  // Two runs differ by √2 times what one is off, and a step, the mean of the two, is off by 1/√2 of one.
  const ofOneStep = Math.sqrt(mean(apart.map((d) => d * d))) / 2;
  const db = mean(all.map((step) => step.db));
  const reach = (studentTQuantile(0.975, apart.length) * ofOneStep * Math.hypot(...all.map(({ grows }) => grows))) / all.length;
  // Of 18 steps one is beyond a 95 % bound most of the time, so each gets its share of the 5 %.
  const clearOf = studentTQuantile(1 - 0.025 / all.length, apart.length) * ofOneStep;
  const judged = (steps: Heard[]): StepChange[] => steps.map(({ grows, ...step }) => ({ ...step, clear: Math.abs(step.db) > clearOf * grows }));
  return { db, ci95: [db - reach, db + reach], speeds: judged(speeds), accels: judged(accels), stillDb: second.stillDb - first.stillDb };
}
