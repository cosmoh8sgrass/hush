import type { Move } from './planner.js';
import { EXPOSURE_BINS } from './machine.js';
import type { ExposureBins, FeatureKind, MotionStats, PlannedMove } from './types.js';

/** Order of the per-feature accumulators; `Move.kind` is an index into it. */
export const FEATURES: FeatureKind[] = [
  'outer-wall',
  'inner-wall',
  'infill',
  'solid-infill',
  'gap-infill',
  'top-surface',
  'bottom-surface',
  'bridge',
  'support',
  'skirt-brim',
  'prime-tower',
  'travel',
  'other',
];
export const KIND_TRAVEL = FEATURES.indexOf('travel');
export const KIND_OTHER = FEATURES.indexOf('other');
/** Moves issued by the firmware's own tool-change routines rather than by a line of the file. */
export const KIND_TOOL_CHANGE = FEATURES.length;

/**
 * A start or stop counts as hard when it changes the toolhead's XY speed by more than
 * `HARD_CHANGE` mm/s at more than `HARD_ACCEL` mm/s^2, which is half the U1's stock
 * `default_acceleration`. The push on the frame is mass times acceleration, so these are the
 * ones a table passes on.
 */
export const HARD_ACCEL = 5000;
export const HARD_CHANGE = 100;

/** The slicer's `;TYPE:` label -> feature class. */
export function featureFromLabel(label: string): number {
  switch (label.trim().toLowerCase()) {
    case 'outer wall':
    // PrusaSlicer's name for the same feature, for files from another slicer.
    case 'external perimeter':
      return 0;
    case 'inner wall':
      return 1;
    case 'sparse infill':
      return 2;
    case 'internal solid infill':
      return 3;
    case 'gap infill':
      return 4;
    case 'top surface':
      return 5;
    case 'bottom surface':
      return 6;
    case 'bridge':
    case 'internal bridge':
    case 'overhang wall':
      return 7;
    case 'support':
    case 'support interface':
    case 'support transition':
      return 8;
    case 'skirt':
    case 'brim':
      return 9;
    case 'prime tower':
      return 10;
    default:
      return KIND_OTHER;
  }
}

/** Bin i covers (edge[i-1], edge[i]]; anything above the last edge is counted in the last bin. */
function binOf(edges: number[], value: number): number {
  const last = edges.length - 1;
  for (let i = 0; i < last; i++) {
    if (value <= (edges[i] as number)) return i;
  }
  return last;
}

/** The same for the speeds, whose edges are evenly spaced. A speed a rounding error above an edge is at the edge. */
function speedBinOf(edges: number[], speed: number): number {
  return Math.max(0, Math.min(edges.length - 1, Math.ceil(speed / (edges[0] as number) - 1e-6) - 1));
}

/** Running totals for one stretch of the print. */
export class StatsAccumulator {
  time = 0;
  printTime = 0;
  travelTime = 0;
  toolChangeTime = 0;
  waitTime = 0;
  toolChanges = 0;
  distance = 0;
  travelDistance = 0;
  peakVelocity = 0;
  peakAccel = 0;
  accelPhases = 0;
  hardStarts = 0;
  zReversals = 0;
  zPeakAccel = 0;
  zPeakVelocity = 0;
  partFanSeconds = 0;
  auxFanSeconds = 0;
  readonly secondsAtVelocity: number[];
  readonly secondsAtAccel: number[];
  readonly featureSeconds = new Float64Array(FEATURES.length);
  /** One more place than there are features, for tool changes. */
  readonly featureHardStarts = new Uint32Array(FEATURES.length + 1);

  constructor(private readonly bins: ExposureBins) {
    this.secondsAtVelocity = new Array<number>(bins.velocity.length).fill(0);
    this.secondsAtAccel = new Array<number>(bins.accel.length).fill(0);
  }

  /** Time with the head stationary (dwell, heating, queue restart). */
  addIdle(seconds: number, inToolChange: boolean, partFan: number, auxFan: number): void {
    this.time += seconds;
    if (inToolChange) this.toolChangeTime += seconds;
    else this.waitTime += seconds;
    this.partFanSeconds += partFan * seconds;
    this.auxFanSeconds += auxFan * seconds;
  }

  /** Spread a constant-acceleration ramp between two XY speeds over the velocity bins. */
  private addRamp(v0: number, v1: number, seconds: number): void {
    if (seconds <= 0) return;
    const edges = this.bins.velocity;
    const lo = Math.min(v0, v1);
    const hi = Math.max(v0, v1);
    const first = speedBinOf(edges, lo);
    const last = speedBinOf(edges, hi);
    if (first === last || hi <= lo) {
      this.secondsAtVelocity[first] = (this.secondsAtVelocity[first] as number) + seconds;
      return;
    }
    // Speed changes linearly with time, so each bin gets the share of the speed range it covers.
    const perSpeed = seconds / (hi - lo);
    let from = lo;
    for (let i = first; i <= last; i++) {
      const to = i === last ? hi : Math.min(hi, edges[i] as number);
      this.secondsAtVelocity[i] = (this.secondsAtVelocity[i] as number) + (to - from) * perSpeed;
      from = to;
    }
  }

  /**
   * Account one planned move. `phase` and `zDirection` carry the state that runs across
   * moves (and across accumulators): the last acceleration sign and the last Z direction.
   */
  addMove(move: Move, state: RunState): void {
    this.account(
      move.kind,
      move.isKinematicMove,
      move.moveD,
      Math.sqrt(move.axesR0 * move.axesR0 + move.axesR1 * move.axesR1),
      move.axesD2,
      move.startV,
      move.cruiseV,
      move.endV,
      move.accel,
      move.accelT,
      move.cruiseT,
      move.decelT,
      move.partFan,
      move.auxFan,
      state,
    );
  }

  /** The same accounting for a move as `SimOptions.onMove` reports it. */
  addPlanned(move: PlannedMove, state: RunState): void {
    const dx = move.delta[0];
    const dy = move.delta[1];
    const dz = move.delta[2];
    const kinematic = dx !== 0 || dy !== 0 || dz !== 0;
    this.account(
      move.feature === 'tool-change' ? KIND_TOOL_CHANGE : FEATURES.indexOf(move.feature),
      kinematic,
      move.distance,
      kinematic ? Math.sqrt(dx * dx + dy * dy) / move.distance : 0,
      dz,
      move.startV,
      move.cruiseV,
      move.endV,
      move.accel,
      move.accelT,
      move.cruiseT,
      move.decelT,
      move.partFan,
      move.auxFan,
      state,
    );
  }

  private account(
    kind: number,
    kinematic: boolean,
    moveD: number,
    xyRatio: number,
    dz: number,
    startV: number,
    cruiseV: number,
    endV: number,
    accel: number,
    accelT: number,
    cruiseT: number,
    decelT: number,
    partFan: number,
    auxFan: number,
    state: RunState,
  ): void {
    const seconds = accelT + cruiseT + decelT;
    this.time += seconds;
    this.partFanSeconds += partFan * seconds;
    this.auxFanSeconds += auxFan * seconds;

    if (kind === KIND_TOOL_CHANGE) {
      this.toolChangeTime += seconds;
    } else {
      this.featureSeconds[kind] = (this.featureSeconds[kind] as number) + seconds;
      if (kind === KIND_TRAVEL) this.travelTime += seconds;
      else this.printTime += seconds;
      if (kinematic) {
        this.distance += moveD;
        if (kind === KIND_TRAVEL) this.travelDistance += moveD;
      }
    }

    if (!kinematic) {
      state.phase = 0;
      return;
    }

    if (xyRatio > 1e-9) {
      const cruise = cruiseV * xyRatio;
      if (cruise > this.peakVelocity) this.peakVelocity = cruise;
      this.addRamp(startV * xyRatio, cruise, accelT);
      if (cruiseT > 0) {
        const bin = speedBinOf(this.bins.velocity, cruise);
        this.secondsAtVelocity[bin] = (this.secondsAtVelocity[bin] as number) + cruiseT;
      }
      this.addRamp(cruise, endV * xyRatio, decelT);
      const ramp = accelT + decelT;
      const xyAccel = accel * xyRatio;
      if (ramp > 0) {
        if (xyAccel > this.peakAccel) this.peakAccel = xyAccel;
        const bin = binOf(this.bins.accel, xyAccel);
        this.secondsAtAccel[bin] = (this.secondsAtAccel[bin] as number) + ramp;
      }
      // A phase is a run of acceleration with one sign; a cruise or a stop ends it.
      if (accelT > 0 && state.phase !== 1) {
        this.accelPhases++;
        state.phase = 1;
        state.change = 0;
      }
      if (accelT > 0 && xyAccel > HARD_ACCEL) this.addHard(cruise - startV * xyRatio, kind, state);
      if (cruiseT > 0) state.phase = 0;
      if (decelT > 0 && state.phase !== -1) {
        this.accelPhases++;
        state.phase = -1;
        state.change = 0;
      }
      if (decelT > 0 && xyAccel > HARD_ACCEL) this.addHard(cruise - endV * xyRatio, kind, state);
    } else {
      state.phase = 0;
    }

    if (dz) {
      const direction = dz > 0 ? 1 : -1;
      if (state.zDirection !== 0 && direction !== state.zDirection) this.zReversals++;
      state.zDirection = direction;
      const zRatio = Math.abs(dz) / moveD;
      const zVelocity = cruiseV * zRatio;
      if (zVelocity > this.zPeakVelocity) this.zPeakVelocity = zVelocity;
      if (accelT + decelT > 0) {
        const zAccel = accel * zRatio;
        if (zAccel > this.zPeakAccel) this.zPeakAccel = zAccel;
      }
    }
  }

  /** One long start is often cut into several moves, so the change of speed adds up over the phase and counts once. */
  private addHard(change: number, kind: number, state: RunState): void {
    const before = state.change;
    state.change += change;
    if (before > HARD_CHANGE || state.change <= HARD_CHANGE) return;
    this.hardStarts++;
    const place = kind === KIND_TOOL_CHANGE ? FEATURES.length : kind;
    this.featureHardStarts[place] = (this.featureHardStarts[place] as number) + 1;
  }

  finish(): MotionStats {
    const secondsByFeature: MotionStats['secondsByFeature'] = {};
    const hardStartsByFeature: MotionStats['hardStartsByFeature'] = {};
    for (let i = 0; i < FEATURES.length; i++) {
      const seconds = this.featureSeconds[i] as number;
      if (seconds > 0) secondsByFeature[FEATURES[i] as FeatureKind] = seconds;
    }
    this.featureHardStarts.forEach((count, i) => {
      if (count > 0) hardStartsByFeature[FEATURES[i] ?? 'tool-change'] = count;
    });
    return {
      time: this.time,
      motionTime: this.printTime + this.travelTime,
      printTime: this.printTime,
      travelTime: this.travelTime,
      toolChangeTime: this.toolChangeTime,
      waitTime: this.waitTime,
      toolChanges: this.toolChanges,
      distance: this.distance,
      travelDistance: this.travelDistance,
      peakVelocity: this.peakVelocity,
      peakAccel: this.peakAccel,
      secondsAtVelocity: this.secondsAtVelocity.slice(),
      secondsAtAccel: this.secondsAtAccel.slice(),
      accelPhases: this.accelPhases,
      hardStarts: this.hardStarts,
      zReversals: this.zReversals,
      zPeakAccel: this.zPeakAccel,
      zPeakVelocity: this.zPeakVelocity,
      partFanDuty: this.time > 0 ? this.partFanSeconds / this.time : 0,
      auxFanDuty: this.time > 0 ? this.auxFanSeconds / this.time : 0,
      secondsByFeature,
      hardStartsByFeature,
    };
  }
}

export interface RunState {
  /** +1 accelerating, -1 decelerating, 0 cruising or stopped. */
  phase: number;
  /** mm/s gained or lost at a hard acceleration in the phase that is running. */
  change: number;
  /** Sign of the last Z-moving segment, 0 before the first one. */
  zDirection: number;
}

/**
 * `MotionStats` over chosen sets of planned moves: feed it the moves `SimOptions.onMove`
 * reports, each into the slot of the set it belongs to, in order. Only moves are counted,
 * so `time` has no waits in it. The slots share one run of acceleration phases and Z
 * directions, so moves of one slot interleaved with another's count as they ran.
 */
export class MoveStats {
  private readonly parts: StatsAccumulator[] = [];
  private readonly state: RunState = { phase: 0, change: 0, zDirection: 0 };

  constructor(slots = 1, bins: ExposureBins = EXPOSURE_BINS) {
    if (!(Number.isInteger(slots) && slots >= 1)) throw new RangeError('MoveStats needs at least one slot.');
    for (let i = 0; i < slots; i++) this.parts.push(new StatsAccumulator(bins));
  }

  get slots(): number {
    return this.parts.length;
  }

  add(move: PlannedMove, slot = 0): void {
    const part = this.parts[slot];
    if (!part) throw new RangeError(`MoveStats has no slot ${slot}.`);
    part.addPlanned(move, this.state);
  }

  finish(slot = 0): MotionStats {
    const part = this.parts[slot];
    if (!part) throw new RangeError(`MoveStats has no slot ${slot}.`);
    return part.finish();
  }
}

function addInto(target: number[], source: number[]): void {
  for (let i = 0; i < source.length; i++) target[i] = (target[i] ?? 0) + (source[i] as number);
}

/**
 * Combine stat blocks of separate stretches into one: totals add up, peaks take the
 * maximum, fan duties are weighted by each block's time.
 */
export function mergeStats(parts: MotionStats[]): MotionStats {
  const out: MotionStats = {
    time: 0,
    motionTime: 0,
    printTime: 0,
    travelTime: 0,
    toolChangeTime: 0,
    waitTime: 0,
    toolChanges: 0,
    distance: 0,
    travelDistance: 0,
    peakVelocity: 0,
    peakAccel: 0,
    secondsAtVelocity: [],
    secondsAtAccel: [],
    accelPhases: 0,
    hardStarts: 0,
    zReversals: 0,
    zPeakAccel: 0,
    zPeakVelocity: 0,
    partFanDuty: 0,
    auxFanDuty: 0,
    secondsByFeature: {},
    hardStartsByFeature: {},
  };
  let partFanSeconds = 0;
  let auxFanSeconds = 0;
  for (const part of parts) {
    out.time += part.time;
    out.motionTime += part.motionTime;
    out.printTime += part.printTime;
    out.travelTime += part.travelTime;
    out.toolChangeTime += part.toolChangeTime;
    out.waitTime += part.waitTime;
    out.toolChanges += part.toolChanges;
    out.distance += part.distance;
    out.travelDistance += part.travelDistance;
    out.peakVelocity = Math.max(out.peakVelocity, part.peakVelocity);
    out.peakAccel = Math.max(out.peakAccel, part.peakAccel);
    addInto(out.secondsAtVelocity, part.secondsAtVelocity);
    addInto(out.secondsAtAccel, part.secondsAtAccel);
    out.accelPhases += part.accelPhases;
    out.hardStarts += part.hardStarts;
    out.zReversals += part.zReversals;
    out.zPeakAccel = Math.max(out.zPeakAccel, part.zPeakAccel);
    out.zPeakVelocity = Math.max(out.zPeakVelocity, part.zPeakVelocity);
    partFanSeconds += part.partFanDuty * part.time;
    auxFanSeconds += part.auxFanDuty * part.time;
    for (const key of Object.keys(part.secondsByFeature) as FeatureKind[]) {
      out.secondsByFeature[key] = (out.secondsByFeature[key] ?? 0) + (part.secondsByFeature[key] ?? 0);
    }
    for (const key of Object.keys(part.hardStartsByFeature) as Array<keyof MotionStats['hardStartsByFeature']>) {
      out.hardStartsByFeature[key] = (out.hardStartsByFeature[key] ?? 0) + (part.hardStartsByFeature[key] ?? 0);
    }
  }
  out.partFanDuty = out.time > 0 ? partFanSeconds / out.time : 0;
  out.auxFanDuty = out.time > 0 ? auxFanSeconds / out.time : 0;
  return out;
}
