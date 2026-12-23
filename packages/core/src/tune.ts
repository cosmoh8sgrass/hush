/**
 * Loosening a level just enough for a finish time.
 *
 * Looseness is one number: 0 is Silent, 1 Night, 2 Evening and 3 the printer's own limits, with
 * everything in between. A level loosened to a position has each cap raised to what that position
 * allows and never lowered. Its fan ceilings stay, because fans cost no time.
 */
import { LEVELS, STOCK } from './levels.js';
import type { LevelTimes } from './schedule.js';
import type { QuietPolicy } from './types.js';

/** The printer's own limits: nothing is slowed. */
export const LOOSEST = 3;
export const AT_EVENING = 2;

type Cap = 'travelSpeed' | 'printSpeed' | 'accel' | 'squareCornerVelocity' | 'zAccel' | 'zVelocity' | 'dockSpeed';
type Caps = Record<Cap, number>;

/** Steps each cap is rounded down to, so a header and a report read well. */
const ROUND: Caps = { travelSpeed: 1, printSpeed: 1, accel: 10, squareCornerVelocity: 0.1, zAccel: 1, zVelocity: 0.1, dockSpeed: 1 };
const CAPS = Object.keys(ROUND) as Cap[];

const OPEN: Caps = {
  travelSpeed: STOCK.maxVelocity,
  printSpeed: STOCK.maxVelocity,
  accel: STOCK.maxAccel,
  squareCornerVelocity: STOCK.squareCornerVelocity,
  zAccel: STOCK.maxZAccel,
  zVelocity: STOCK.maxZVelocity,
  dockSpeed: STOCK.dockSpeed,
};
const STEPS: readonly Caps[] = [LEVELS.silent as Caps, LEVELS.night as Caps, LEVELS.evening as Caps, OPEN];

/**
 * Time a print gains at each whole position, as a share of what it gains at Silent. Over the
 * sample prints in fixtures/ the share is 0.37 to 0.45 at Night and 0.11 to 0.16 at Evening,
 * though the gain itself runs from 6 to 80 %. It only has to be near: what a loosened file really
 * takes is simulated.
 */
const GAIN = [1, 0.43, 0.14, 0] as const;

function split(position: number): [number, number] {
  const at = Math.min(Math.max(position, 0), LOOSEST);
  const step = Math.min(Math.floor(at), LOOSEST - 1);
  return [step, at - step];
}

function gainAt(position: number): number {
  const [step, share] = split(position);
  return (GAIN[step] as number) + ((GAIN[step + 1] as number) - (GAIN[step] as number)) * share;
}

/** A cap at a position. Between two levels it runs by equal ratios, which is how speed is felt. */
function capAt(cap: Cap, position: number): number {
  const [step, share] = split(position);
  const from = (STEPS[step] as Caps)[cap];
  const to = (STEPS[step + 1] as Caps)[cap];
  return from * (to / from) ** share;
}

function roundDown(value: number, step: number): number {
  return Math.round(Math.floor(value / step + 1e-6) * step * 1000) / 1000;
}

/** `policy` with every cap raised to what `position` allows. */
export function loosen(policy: QuietPolicy, position: number): QuietPolicy {
  const loosened = { ...policy, label: `${policy.label}, loosened` };
  // Keeping out of speeds costs time as well, so on the last stretch before "as sliced" the way around them gets shorter.
  if (policy.avoidSpeeds && position > AT_EVENING) {
    const share = position - AT_EVENING;
    loosened.avoidSpeeds = policy.avoidSpeeds.map(({ from, to }) => ({ from: Math.ceil(from * (to / from) ** share), to })).filter(({ from, to }) => from < to);
  }
  for (const cap of CAPS) {
    const own = policy[cap];
    if (own !== null) loosened[cap] = Math.max(own, roundDown(capAt(cap, position), ROUND[cap]));
  }
  return loosened;
}

/** Where a policy sits: the position of its tightest limit. Below it, loosening changes nothing. */
export function positionOf(policy: QuietPolicy): number {
  let position: number = policy.avoidSpeeds?.length ? AT_EVENING : LOOSEST;
  for (const cap of ['travelSpeed', 'printSpeed', 'accel'] as const) {
    const own = policy[cap];
    if (own === null) continue;
    for (let step = 0; step < position; step++) {
      const from = (STEPS[step] as Caps)[cap];
      const to = (STEPS[step + 1] as Caps)[cap];
      if (own < to) position = Math.min(position, Math.max(0, step + Math.log(own / from) / Math.log(to / from)));
    }
  }
  return position;
}

/** An estimate of the layer times at `position`, from those as sliced and at the policy itself. */
export function loosenedTimes(normal: readonly number[], tail: number, own: LevelTimes, policy: QuietPolicy, position: number): LevelTimes {
  const from = positionOf(policy);
  if (position <= from) return own;
  const all = gainAt(from);
  const share = all > 0 ? gainAt(position) / all : 0;
  const between = (sliced: number, quiet: number): number => sliced + (quiet - sliced) * share;
  return { quiet: own.quiet.map((seconds, i) => between(normal[i] as number, seconds)), quietTail: between(tail, own.quietTail) };
}

/**
 * The tightest position that finishes no later than `target`, by halving between one known to be
 * late and one known to be in time. `finishAt` must not rise with the position.
 */
export function tightestInTime(late: number, ok: number, target: number, finishAt: (position: number) => number): number {
  for (let i = 0; i < 16; i++) {
    const middle = (late + ok) / 2;
    if (finishAt(middle) <= target) ok = middle;
    else late = middle;
  }
  return ok;
}
