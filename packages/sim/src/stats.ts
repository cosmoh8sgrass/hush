import type { Move } from './planner.js';
import type { ExposureBins, FeatureKind, MotionStats } from './types.js';

/** Order of the per-feature accumulators; `Move.kind` is an index into it. */
export const FEATURES: FeatureKind[] = [
  'outer-wall',
  'inner-wall',
  'infill',
  'solid-infill',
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

/** The slicer's `;TYPE:` label -> feature class. */
export function featureFromLabel(label: string): number {
  switch (label.trim().toLowerCase()) {
    case 'outer wall':
      return 0;
    case 'inner wall':
      return 1;
    case 'sparse infill':
      return 2;
    case 'internal solid infill':
      return 3;
    case 'top surface':
      return 4;
    case 'bottom surface':
      return 5;
    case 'bridge':
    case 'internal bridge':
    case 'overhang wall':
      return 6;
    case 'support':
    case 'support interface':
    case 'support transition':
      return 7;
    case 'skirt':
    case 'brim':
      return 8;
    case 'prime tower':
      return 9;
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
  zReversals = 0;
  zPeakAccel = 0;
  zPeakVelocity = 0;
  partFanSeconds = 0;
  auxFanSeconds = 0;
  readonly secondsAtVelocity: number[];
  readonly secondsAtAccel: number[];
  readonly featureSeconds = new Float64Array(FEATURES.length);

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
    const first = binOf(edges, lo);
    const last = binOf(edges, hi);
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
    const seconds = move.accelT + move.cruiseT + move.decelT;
    this.time += seconds;
    this.partFanSeconds += move.partFan * seconds;
    this.auxFanSeconds += move.auxFan * seconds;

    const kind = move.kind;
    if (kind === KIND_TOOL_CHANGE) {
      this.toolChangeTime += seconds;
    } else {
      this.featureSeconds[kind] = (this.featureSeconds[kind] as number) + seconds;
      if (kind === KIND_TRAVEL) this.travelTime += seconds;
      else this.printTime += seconds;
      if (move.isKinematicMove) {
        this.distance += move.moveD;
        if (kind === KIND_TRAVEL) this.travelDistance += move.moveD;
      }
    }

    if (!move.isKinematicMove) {
      state.phase = 0;
      return;
    }

    const xyRatio = Math.sqrt(move.axesR0 * move.axesR0 + move.axesR1 * move.axesR1);
    if (xyRatio > 1e-9) {
      const cruise = move.cruiseV * xyRatio;
      if (cruise > this.peakVelocity) this.peakVelocity = cruise;
      this.addRamp(move.startV * xyRatio, cruise, move.accelT);
      if (move.cruiseT > 0) {
        const bin = binOf(this.bins.velocity, cruise);
        this.secondsAtVelocity[bin] = (this.secondsAtVelocity[bin] as number) + move.cruiseT;
      }
      this.addRamp(cruise, move.endV * xyRatio, move.decelT);
      const ramp = move.accelT + move.decelT;
      if (ramp > 0) {
        const accel = move.accel * xyRatio;
        if (accel > this.peakAccel) this.peakAccel = accel;
        const bin = binOf(this.bins.accel, accel);
        this.secondsAtAccel[bin] = (this.secondsAtAccel[bin] as number) + ramp;
      }
      // A phase is a run of acceleration with one sign; a cruise or a stop ends it.
      if (move.accelT > 0 && state.phase !== 1) {
        this.accelPhases++;
        state.phase = 1;
      }
      if (move.cruiseT > 0) state.phase = 0;
      if (move.decelT > 0 && state.phase !== -1) {
        this.accelPhases++;
        state.phase = -1;
      }
    } else {
      state.phase = 0;
    }

    if (move.axesD2) {
      const direction = move.axesD2 > 0 ? 1 : -1;
      if (state.zDirection !== 0 && direction !== state.zDirection) this.zReversals++;
      state.zDirection = direction;
      const zRatio = Math.abs(move.axesR2);
      const zVelocity = move.cruiseV * zRatio;
      if (zVelocity > this.zPeakVelocity) this.zPeakVelocity = zVelocity;
      if (move.accelT + move.decelT > 0) {
        const zAccel = move.accel * zRatio;
        if (zAccel > this.zPeakAccel) this.zPeakAccel = zAccel;
      }
    }
  }

  finish(): MotionStats {
    const secondsByFeature: Partial<Record<FeatureKind, number>> = {};
    for (let i = 0; i < FEATURES.length; i++) {
      const seconds = this.featureSeconds[i] as number;
      if (seconds > 0) secondsByFeature[FEATURES[i] as FeatureKind] = seconds;
    }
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
      zReversals: this.zReversals,
      zPeakAccel: this.zPeakAccel,
      zPeakVelocity: this.zPeakVelocity,
      partFanDuty: this.time > 0 ? this.partFanSeconds / this.time : 0,
      auxFanDuty: this.time > 0 ? this.auxFanSeconds / this.time : 0,
      secondsByFeature,
    };
  }
}

export interface RunState {
  /** +1 accelerating, -1 decelerating, 0 cruising or stopped. */
  phase: number;
  /** Sign of the last Z-moving segment, 0 before the first one. */
  zDirection: number;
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
    zReversals: 0,
    zPeakAccel: 0,
    zPeakVelocity: 0,
    partFanDuty: 0,
    auxFanDuty: 0,
    secondsByFeature: {},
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
    out.zReversals += part.zReversals;
    out.zPeakAccel = Math.max(out.zPeakAccel, part.zPeakAccel);
    out.zPeakVelocity = Math.max(out.zPeakVelocity, part.zPeakVelocity);
    partFanSeconds += part.partFanDuty * part.time;
    auxFanSeconds += part.auxFanDuty * part.time;
    for (const key of Object.keys(part.secondsByFeature) as FeatureKind[]) {
      out.secondsByFeature[key] = (out.secondsByFeature[key] ?? 0) + (part.secondsByFeature[key] ?? 0);
    }
  }
  out.partFanDuty = out.time > 0 ? partFanSeconds / out.time : 0;
  out.auxFanDuty = out.time > 0 ? auxFanSeconds / out.time : 0;
  return out;
}
