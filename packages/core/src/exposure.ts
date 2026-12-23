/**
 * Which moves of a quiet stretch Hush controls, and which stayed above a cap and why.
 *
 * Whole-print stats count every move the printer makes, including moves no line of the file
 * sets the speed of: the dock moves of a tool change run at the firmware's `switch_accel`,
 * the first use of a toolhead runs `SM_PRINT_PREEXTRUDE_FILAMENT` at its own acceleration,
 * and protected outer walls keep their sliced speed on purpose. Reporting only those peaks
 * would make the caps look broken, and hiding them would not be honest, so each move of a
 * simulation is sorted into the ones Hush controls and the groups it cannot cap.
 */
import { MoveStats } from '@u1-hush/sim';
import type { MotionStats, PlannedMove } from '@u1-hush/sim';
import type { AboveCapGroup, AboveCapReason, QuietPolicy, SpeedBand } from './types.js';

const REASONS: AboveCapReason[] = ['protected-surface', 'tool-change', 'print-end-park', 'first-use-wipe', 'wipe', 'other'];
const R_PROTECTED = 0;
const R_TOOL_CHANGE = 1;
const R_PARK = 2;
const R_FIRST_USE = 3;
const R_WIPE = 4;
const R_OTHER = 5;

const NOTES: Record<AboveCapReason, string> = {
  'protected-surface': 'Outer walls kept their sliced speed and acceleration, so the visible surface prints the same all the way up.',
  'tool-change':
    'The printer swaps toolheads at a fixed acceleration of its own that a print file cannot change; Hush slows these moves but cannot soften their starts and stops.',
  'print-end-park':
    'At the end of the print the printer parks the toolhead at a fixed acceleration of its own that a print file cannot change; Hush slows these moves but cannot soften their starts and stops.',
  'first-use-wipe':
    "The first time each toolhead is used, the printer runs its own purge and nozzle wipe at its own speed and acceleration, which a print file cannot change.",
  wipe: 'Hush leaves the speed of wipes as sliced, because it is also the speed the filament is pulled back at. These wipes are long enough to pass the travel limit; a shorter wipe distance in the slicer keeps them under it.',
  other: 'Some moves Hush should have slowed stayed above the limit. This is a fault in Hush; please report it with the file.',
};

/** Caps as numbers: Infinity where the policy leaves a value as sliced. */
interface Caps {
  travel: number;
  print: number;
  accel: number;
  zVelocity: number;
  zAccel: number;
  dock: number;
}

function capsOf(policy: QuietPolicy): Caps {
  const or = (v: number | null): number => (v === null ? Infinity : v);
  return {
    travel: or(policy.travelSpeed),
    print: or(policy.printSpeed),
    accel: or(policy.accel),
    zVelocity: or(policy.zVelocity),
    zAccel: or(policy.zAccel),
    dock: or(policy.dockSpeed),
  };
}

/** Planner arithmetic lands a hair above a cap it meets exactly. */
function above(value: number, cap: number): boolean {
  return value > cap * (1 + 1e-6) + 1e-9;
}

/**
 * Seconds at speeds Hush keeps out of, from the time at each speed. Only the bins that lie wholly
 * inside them count, so the time is a little short. Null when no bin does.
 */
export function secondsWithin(bands: readonly SpeedBand[], secondsAtVelocity: readonly number[], edges: readonly number[]): number | null {
  let seconds: number | null = null;
  edges.forEach((upper, i) => {
    const lower = i === 0 ? 0 : (edges[i - 1] as number);
    if (bands.some(({ from, to }) => lower >= from && upper <= to)) seconds = (seconds ?? 0) + (secondsAtVelocity[i] ?? 0);
  });
  return seconds;
}

// Per slot and reason: moves, seconds, peak velocity, peak acceleration.
const FIELDS = 4;

/**
 * Sorts the moves of one simulation, layer by layer. Slot `i` is layer `i`; slot
 * `layerCount` is the end block. Moves of the start block are not counted: Hush never
 * changes it.
 */
export class MoveSorter {
  private readonly controlled: MoveStats;
  private readonly groups: Float64Array;
  /** By slot; null for a slot that is not quiet. */
  private readonly caps: ReadonlyArray<Caps | null>;
  private sawLayer = false;

  /** `levels`: the policy of each layer; the end block has the last one's. Null: only the controlled moves are counted (the print as sliced). */
  constructor(
    private readonly layerCount: number,
    private readonly protectSurface: boolean,
    levels: ReadonlyArray<QuietPolicy | null> | null,
  ) {
    this.controlled = new MoveStats(layerCount + 1);
    const known = new Map<QuietPolicy, Caps>();
    const capsAt = (policy: QuietPolicy | null | undefined): Caps | null => {
      if (!policy) return null;
      if (!known.has(policy)) known.set(policy, capsOf(policy));
      return known.get(policy) as Caps;
    };
    this.caps = levels ? [...levels.map(capsAt), capsAt(levels[levels.length - 1])] : [];
    this.groups = new Float64Array(levels ? (layerCount + 1) * REASONS.length * FIELDS : 0);
  }

  readonly onMove = (move: PlannedMove): void => {
    let slot = move.layer;
    if (slot >= 0) this.sawLayer = true;
    else if (this.sawLayer) slot = this.layerCount;
    else return;

    const [dx, dy, dz, de] = move.delta;
    const xy = dx !== 0 || dy !== 0;
    const extruding = xy && de > 0;
    let reason = -1;
    if (move.origin === 'pre-extrude') reason = R_FIRST_USE;
    else if (move.feature === 'tool-change') reason = move.origin === 'print-end' ? R_PARK : R_TOOL_CHANGE;
    else if (this.protectSurface && move.origin === 'file' && move.feature === 'outer-wall' && extruding) reason = R_PROTECTED;
    const caps = this.caps[slot];
    // Only its speed: the acceleration of a wipe is lowered like that of any travel.
    if (reason < 0 && caps && xy && de < 0 && above(move.cruiseV, caps.travel) && !above(move.accel, caps.accel)) reason = R_WIPE;
    if (reason < 0) this.controlled.add(move, slot);

    if (!caps || !(xy || dz !== 0) || !(move.distance > 0)) return;
    const ramps = move.accelT + move.decelT > 0;
    const xyRatio = Math.sqrt(dx * dx + dy * dy) / move.distance;
    const zRatio = Math.abs(dz) / move.distance;
    const velocity = move.cruiseV * xyRatio;
    const accel = ramps ? move.accel * xyRatio : 0;
    const speedCap = reason === R_TOOL_CHANGE || reason === R_PARK ? caps.dock : extruding ? caps.print : caps.travel;
    const over =
      above(velocity, speedCap) ||
      above(accel, caps.accel) ||
      above(move.cruiseV * zRatio, caps.zVelocity) ||
      above(ramps ? move.accel * zRatio : 0, caps.zAccel);
    if (!over) return;
    const at = (slot * REASONS.length + (reason < 0 ? R_OTHER : reason)) * FIELDS;
    const g = this.groups;
    g[at] = (g[at] as number) + 1;
    g[at + 1] = (g[at + 1] as number) + move.accelT + move.cruiseT + move.decelT;
    if (velocity > (g[at + 2] as number)) g[at + 2] = velocity;
    if (accel > (g[at + 3] as number)) g[at + 3] = accel;
  };

  /** What was sorted, as plain data that can cross to another thread. */
  finish(): SortedMoves {
    const controlled: MotionStats[] = [];
    for (let slot = 0; slot <= this.layerCount; slot++) controlled.push(this.controlled.finish(slot));
    return { controlled, above: this.groups };
  }
}

/** The moves of one simulation, sorted. Slot `i` is layer `i`; the last slot is the end block. */
export interface SortedMoves {
  /** Stats of the moves Hush controls, by slot. */
  controlled: MotionStats[];
  /** Moves above a cap by slot and reason, `FIELDS` numbers each. Empty for the print as sliced. */
  above: Float64Array;
}

/** Moves above a cap in `slots`, one group per reason that has any, in a fixed order. */
export function aboveCaps({ above: g }: SortedMoves, slots: ReadonlyArray<number>): AboveCapGroup[] {
  const out: AboveCapGroup[] = [];
  if (g.length === 0) return out;
  for (let r = 0; r < REASONS.length; r++) {
    let moves = 0;
    let seconds = 0;
    let peakVelocity = 0;
    let peakAccel = 0;
    for (const slot of slots) {
      const at = (slot * REASONS.length + r) * FIELDS;
      moves += g[at] as number;
      seconds += g[at + 1] as number;
      peakVelocity = Math.max(peakVelocity, g[at + 2] as number);
      peakAccel = Math.max(peakAccel, g[at + 3] as number);
    }
    if (moves > 0) {
      const reason = REASONS[r] as AboveCapReason;
      out.push({ reason, note: NOTES[reason], moves, seconds, peakVelocity, peakAccel });
    }
  }
  return out;
}
