/**
 * Port of the motion planner in Snapmaker's Klipper fork (u1-klipper ec74215):
 * `Move`, `LookAheadQueue` and the parts of `ToolHead` that decide timing, from
 * `klippy/toolhead.py`, with the limits applied by `klippy/kinematics/corexy.py`
 * `check_move` and `klippy/kinematics/extruder.py` `check_move` / `calc_junction`.
 *
 * Names follow the Python so the two can be read side by side. Suffixes as there:
 * _d distance (mm), _v velocity (mm/s), _v2 velocity squared, _t seconds, _r ratio.
 */

// klippy/toolhead.py
const LOOKAHEAD_FLUSH_TIME = 0.25;
const BUFFER_TIME_HIGH = 2.0;
const EXTRUDE_ONLY_ACCEL = 99999999.9;

export class Move {
  axesD0 = 0;
  axesD1 = 0;
  axesD2 = 0;
  axesD3 = 0;
  axesR0 = 0;
  axesR1 = 0;
  axesR2 = 0;
  axesR3 = 0;
  moveD = 0;
  accel = 0;
  junctionDeviation = 0;
  isKinematicMove = true;
  minMoveT = 0;
  maxStartV2 = 0;
  maxCruiseV2 = 0;
  deltaV2 = 0;
  maxSmoothedV2 = 0;
  smoothDeltaV2 = 0;
  // Filled by setJunction when the move leaves the look-ahead queue.
  startV = 0;
  cruiseV = 0;
  endV = 0;
  accelT = 0;
  cruiseT = 0;
  decelT = 0;
  // Bookkeeping for the caller; the planner never reads these.
  startX = 0;
  startY = 0;
  startZ = 0;
  owner = 0;
  kind = 0;
  origin = 0;
  line = 0;
  partFan = 0;
  auxFan = 0;

  limitSpeed(speed: number, accel: number): void {
    const speed2 = speed * speed;
    if (speed2 < this.maxCruiseV2) {
      this.maxCruiseV2 = speed2;
      this.minMoveT = this.moveD / speed;
    }
    this.accel = Math.min(this.accel, accel);
    this.deltaV2 = 2.0 * this.moveD * this.accel;
    this.smoothDeltaV2 = Math.min(this.smoothDeltaV2, this.deltaV2);
  }

  setJunction(startV2: number, cruiseV2: number, endV2: number): void {
    const halfInvAccel = 0.5 / this.accel;
    const accelD = (cruiseV2 - startV2) * halfInvAccel;
    const decelD = (cruiseV2 - endV2) * halfInvAccel;
    const cruiseD = this.moveD - accelD - decelD;
    const startV = (this.startV = Math.sqrt(startV2));
    const cruiseV = (this.cruiseV = Math.sqrt(cruiseV2));
    const endV = (this.endV = Math.sqrt(endV2));
    this.accelT = accelD / ((startV + cruiseV) * 0.5);
    this.cruiseT = cruiseD / cruiseV;
    this.decelT = decelD / ((endV + cruiseV) * 0.5);
  }

  get duration(): number {
    return this.accelT + this.cruiseT + this.decelT;
  }
}

export interface ToolheadLimits {
  maxVelocity: number;
  maxAccel: number;
  minCruiseRatio: number;
  squareCornerVelocity: number;
  maxZVelocity: number;
  maxZAccel: number;
  maxExtrudeOnlyVelocity: number;
  maxExtrudeOnlyAccel: number;
  instantCornerVelocity: number;
}

/**
 * The toolhead: current limits, commanded position and the look-ahead queue.
 * `onMove` is called once per move, in order, when its trapezoid is final
 * (the equivalent of `ToolHead._process_moves`).
 */
export class Toolhead {
  maxVelocity: number;
  maxAccel: number;
  minCruiseRatio: number;
  squareCornerVelocity: number;
  junctionDeviation = 0;
  maxAccelToDecel = 0;
  maxZVelocity: number;
  maxZAccel: number;
  maxEVelocity: number;
  maxEAccel: number;
  instantCornerV: number;
  // [printer] z_junction_dv: 0 and z_junction_dv_enable: False in lava/printer.cfg, so the
  // fork's Z junction limit is off unless a SET_Z_JUNCTION_DV command turns it on.
  zJunctionDv: number | null = 0;
  zJunctionDvEnable = false;
  zJunctionMinDz = 0.1;

  readonly pos = new Float64Array(4);

  private queue: Move[] = [];
  private junctionFlush = BUFFER_TIME_HIGH;
  /** True in the firmware's "NeedPrime"/"Priming" states: nothing has been planned since the last full stop. */
  private needPrime = true;
  private pool: Move[] = [];
  private delayedMoves: Move[] = [];
  private delayedStart: number[] = [];
  private delayedEnd: number[] = [];

  /**
   * Called before the moves of one `ToolHead._process_moves` batch are reported. `restart` is
   * true when the head had been planned to a stop since the previous batch, which is when the
   * firmware calls `_calc_print_time`.
   */
  beforeMoves: ((first: Move, restart: boolean) => void) | null = null;
  /** Called after the last move of a batch has been reported. */
  afterMoves: (() => void) | null = null;

  // Tags copied onto each new move.
  owner = 0;
  kind = 0;
  origin = 0;
  line = 0;
  partFan = 0;
  auxFan = 0;

  constructor(
    limits: ToolheadLimits,
    private readonly onMove: (move: Move) => void,
  ) {
    this.maxVelocity = limits.maxVelocity;
    this.maxAccel = limits.maxAccel;
    this.minCruiseRatio = limits.minCruiseRatio;
    this.squareCornerVelocity = limits.squareCornerVelocity;
    this.maxZVelocity = limits.maxZVelocity;
    this.maxZAccel = limits.maxZAccel;
    this.maxEVelocity = limits.maxExtrudeOnlyVelocity;
    this.maxEAccel = limits.maxExtrudeOnlyAccel;
    this.instantCornerV = limits.instantCornerVelocity;
    this.calcJunctionDeviation();
  }

  /** ToolHead._calc_junction_deviation */
  calcJunctionDeviation(): void {
    const scv2 = this.squareCornerVelocity * this.squareCornerVelocity;
    this.junctionDeviation = (scv2 * (Math.SQRT2 - 1.0)) / this.maxAccel;
    this.maxAccelToDecel = this.maxAccel * (1.0 - this.minCruiseRatio);
  }

  get pending(): number {
    return this.queue.length;
  }

  /** ToolHead.move: build the move, apply kinematic and extruder limits, queue it. */
  move(x: number, y: number, z: number, e: number, speed: number): void {
    const pos = this.pos;
    const move = this.pool.pop() ?? new Move();
    // Move.__init__
    let velocity = Math.min(speed, this.maxVelocity);
    let d0 = x - (pos[0] as number);
    let d1 = y - (pos[1] as number);
    let d2 = z - (pos[2] as number);
    const d3 = e - (pos[3] as number);
    let moveD = Math.sqrt(d0 * d0 + d1 * d1 + d2 * d2);
    let invMoveD: number;
    move.accel = this.maxAccel;
    move.isKinematicMove = true;
    if (moveD < 0.000000001) {
      // Extrude only move
      d0 = d1 = d2 = 0;
      moveD = Math.abs(d3);
      invMoveD = moveD ? 1.0 / moveD : 0;
      move.accel = EXTRUDE_ONLY_ACCEL;
      velocity = speed;
      move.isKinematicMove = false;
    } else {
      invMoveD = 1.0 / moveD;
    }
    if (!moveD) {
      this.pool.push(move);
      return;
    }
    move.axesD0 = d0;
    move.axesD1 = d1;
    move.axesD2 = d2;
    move.axesD3 = d3;
    move.moveD = moveD;
    move.axesR0 = d0 * invMoveD;
    move.axesR1 = d1 * invMoveD;
    move.axesR2 = d2 * invMoveD;
    move.axesR3 = d3 * invMoveD;
    move.junctionDeviation = this.junctionDeviation;
    move.minMoveT = moveD / velocity;
    move.maxStartV2 = 0;
    move.maxCruiseV2 = velocity * velocity;
    move.deltaV2 = 2.0 * moveD * move.accel;
    move.maxSmoothedV2 = 0;
    move.smoothDeltaV2 = 2.0 * moveD * this.maxAccelToDecel;
    move.startX = pos[0] as number;
    move.startY = pos[1] as number;
    move.startZ = pos[2] as number;
    move.owner = this.owner;
    move.kind = this.kind;
    move.origin = this.origin;
    move.line = this.line;
    move.partFan = this.partFan;
    move.auxFan = this.auxFan;

    if (move.isKinematicMove && d2) {
      // CoreXYKinematics.check_move: a move with Z is held to the Z axis limits.
      const zRatio = moveD / Math.abs(d2);
      move.limitSpeed(this.maxZVelocity * zRatio, this.maxZAccel * zRatio);
    }
    if (d3) {
      // PrinterExtruder.check_move: extrude-only and retracting moves are held to the extruder limits.
      const axisR = move.axesR3;
      if ((!d0 && !d1) || axisR < 0) {
        const invExtrudeR = 1.0 / Math.abs(axisR);
        move.limitSpeed(this.maxEVelocity * invExtrudeR, this.maxEAccel * invExtrudeR);
      }
    }

    if (move.isKinematicMove) {
      pos[0] = x;
      pos[1] = y;
      pos[2] = z;
    }
    pos[3] = e;

    // LookAheadQueue.add_move
    const queue = this.queue;
    queue.push(move);
    if (queue.length === 1) return;
    this.calcJunction(move, queue[queue.length - 2] as Move);
    this.junctionFlush -= move.minMoveT;
    if (this.junctionFlush <= 0) this.flush(true);
  }

  /** Move.calc_junction, with PrinterExtruder.calc_junction inlined. */
  private calcJunction(move: Move, prev: Move): void {
    // The flow-calibration branch of the fork is not ported: it only runs inside FLOW_CALIBRATE.
    if (!move.isKinematicMove || !prev.isKinematicMove) return;
    const diffR = move.axesR3 - prev.axesR3;
    let extruderV2 = move.maxCruiseV2;
    if (diffR) {
      const v = this.instantCornerV / Math.abs(diffR);
      extruderV2 = v * v;
    }
    let junctionCosTheta = -(move.axesR0 * prev.axesR0 + move.axesR1 * prev.axesR1 + move.axesR2 * prev.axesR2);
    if (junctionCosTheta > 0.999999) return;
    junctionCosTheta = Math.max(junctionCosTheta, -0.999999);
    const sinThetaD2 = Math.sqrt(0.5 * (1.0 - junctionCosTheta));
    const rJd = sinThetaD2 / (1.0 - sinThetaD2);
    const tanThetaD2 = sinThetaD2 / Math.sqrt(0.5 * (1.0 + junctionCosTheta));
    const moveCentripetalV2 = 0.5 * move.moveD * tanThetaD2 * move.accel;
    const prevMoveCentripetalV2 = 0.5 * prev.moveD * tanThetaD2 * prev.accel;
    let maxStartV2 = Math.min(
      rJd * move.junctionDeviation * move.accel,
      rJd * prev.junctionDeviation * prev.accel,
      moveCentripetalV2,
      prevMoveCentripetalV2,
      extruderV2,
      move.maxCruiseV2,
      prev.maxCruiseV2,
      prev.maxStartV2 + prev.deltaV2,
    );
    if (
      this.zJunctionDv !== null &&
      this.zJunctionDvEnable &&
      (Math.abs(move.axesD2) > this.zJunctionMinDz || Math.abs(prev.axesD2) > this.zJunctionMinDz)
    ) {
      const zDz = Math.abs(move.axesR2 - prev.axesR2);
      if (zDz > 1e-12) {
        const zDv = this.zJunctionDv / zDz;
        maxStartV2 = Math.min(maxStartV2, zDv * zDv);
      }
    }
    move.maxStartV2 = maxStartV2;
    move.maxSmoothedV2 = Math.min(maxStartV2, prev.maxSmoothedV2 + prev.smoothDeltaV2);
  }

  /**
   * LookAheadQueue.flush. A lazy flush hands over only the moves whose trapezoids can no
   * longer change; a full flush assumes the head stops after the last queued move.
   */
  private flush(lazy: boolean): void {
    this.junctionFlush = LOOKAHEAD_FLUSH_TIME;
    let updateFlushCount = lazy;
    const queue = this.queue;
    let flushCount = queue.length;
    const delayedMoves = this.delayedMoves;
    const delayedStart = this.delayedStart;
    const delayedEnd = this.delayedEnd;
    let delayed = 0;
    let nextEndV2 = 0;
    let nextSmoothedV2 = 0;
    let peakCruiseV2 = 0;
    for (let i = flushCount - 1; i >= 0; i--) {
      const move = queue[i] as Move;
      const reachableStartV2 = nextEndV2 + move.deltaV2;
      const startV2 = Math.min(move.maxStartV2, reachableStartV2);
      const reachableSmoothedV2 = nextSmoothedV2 + move.smoothDeltaV2;
      const smoothedV2 = Math.min(move.maxSmoothedV2, reachableSmoothedV2);
      if (smoothedV2 < reachableSmoothedV2) {
        // It's possible for this move to accelerate
        if (smoothedV2 + move.smoothDeltaV2 > nextSmoothedV2 || delayed > 0) {
          // This move can decelerate or this is a full accel move after a full decel move
          if (updateFlushCount && peakCruiseV2) {
            flushCount = i;
            updateFlushCount = false;
          }
          peakCruiseV2 = Math.min(move.maxCruiseV2, (smoothedV2 + reachableSmoothedV2) * 0.5);
          if (delayed > 0) {
            // Propagate peak_cruise_v2 to any delayed moves
            if (!updateFlushCount && i < flushCount) {
              let mcV2 = peakCruiseV2;
              for (let k = delayed - 1; k >= 0; k--) {
                const msV2 = delayedStart[k] as number;
                mcV2 = Math.min(mcV2, msV2);
                (delayedMoves[k] as Move).setJunction(Math.min(msV2, mcV2), mcV2, Math.min(delayedEnd[k] as number, mcV2));
              }
            }
            delayed = 0;
          }
        }
        if (!updateFlushCount && i < flushCount) {
          const cruiseV2 = Math.min((startV2 + reachableStartV2) * 0.5, move.maxCruiseV2, peakCruiseV2);
          move.setJunction(Math.min(startV2, cruiseV2), cruiseV2, Math.min(nextEndV2, cruiseV2));
        }
      } else {
        // Delay calculating this move until peak_cruise_v2 is known
        delayedMoves[delayed] = move;
        delayedStart[delayed] = startV2;
        delayedEnd[delayed] = nextEndV2;
        delayed++;
      }
      nextEndV2 = startV2;
      nextSmoothedV2 = smoothedV2;
    }
    if (updateFlushCount || !flushCount) return;
    // ToolHead._process_moves
    const restart = this.needPrime;
    this.needPrime = false;
    if (this.beforeMoves) this.beforeMoves(queue[0] as Move, restart);
    const onMove = this.onMove;
    for (let i = 0; i < flushCount; i++) {
      const move = queue[i] as Move;
      onMove(move);
      this.pool.push(move);
    }
    if (this.afterMoves) this.afterMoves();
    if (flushCount === queue.length) queue.length = 0;
    else queue.splice(0, flushCount);
  }

  /** ToolHead._flush_lookahead: plan everything queued to a full stop. */
  flushLookahead(): void {
    this.flush(false);
    this.needPrime = true;
    this.junctionFlush = BUFFER_TIME_HIGH;
  }

  /**
   * ToolHead.get_last_move_time, as far as planning goes: a full flush, which re-arms the
   * long flush interval only when nothing had been planned since the last stop. Returns true
   * in that case, where the firmware goes on to call `_calc_print_time`.
   */
  getLastMoveTime(): boolean {
    if (this.needPrime) {
      this.flushLookahead();
      return true;
    }
    this.flush(false);
    return false;
  }

  /** ToolHead.set_accel (fork addition): waits for moves, then changes max_accel. */
  setAccel(accel: number): void {
    if (accel < 0) return;
    this.flushLookahead();
    this.maxAccel = accel;
    this.calcJunctionDeviation();
  }
}
