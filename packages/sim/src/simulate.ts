import { CR, LF, SEMICOLON, SPACE, TAB, ascii, decode, parseNumber, startsWith } from './bytes.js';
import { indexGcode } from './index-gcode.js';
import { EXPOSURE_BINS, U1_MACHINE } from './machine.js';
import { Toolhead, type Move } from './planner.js';
import {
  FEATURES,
  KIND_OTHER,
  KIND_TOOL_CHANGE,
  KIND_TRAVEL,
  StatsAccumulator,
  featureFromLabel,
  mergeStats,
  type RunState,
} from './stats.js';
import type {
  FeatureKind,
  GcodeIndex,
  LayerResult,
  MachineModel,
  MoveOrigin,
  PlannedMove,
  SimOptions,
  SimWarning,
  Simulation,
  ToolChangeResult,
  WaitModel,
} from './types.js';

const P_TYPE = ascii(';TYPE:');

const A = 65;
const E = 69;
const F = 70;
const I = 73;
const J = 74;
const K = 75;
const P = 80;
const R = 82;
const S = 83;
const T = 84;
const X = 88;
const Y = 89;
const Z = 90;
const B = 66;

const MAX_PARAMS = 24;
const LOGICAL_TOOLS = 32;

/** Order of `Move.origin`. */
const ORIGINS: MoveOrigin[] = ['file', 'tool-change', 'pre-extrude', 'print-end'];
const ORIGIN_FILE = 0;
const ORIGIN_TOOL_CHANGE = 1;
const ORIGIN_PRE_EXTRUDE = 2;
const ORIGIN_PRINT_END = 3;

// klippy/extras/heaters.py: PID_SETTLE_DELTA. A heater within this of its target does not make M109 wait.
const PID_SETTLE_DELTA = 2;
// klippy/extras/stepper_enable.py: DISABLE_STALL_TIME, dwelt twice by motor_off (M84).
const DISABLE_STALL_TIME = 0.1;
// klippy/toolhead.py: how far step generation trails the planned print time.
const STEPCOMPRESS_FLUSH_TIME = 0.05;
const SDS_CHECK_TIME = 0.001;
// [extruder] min_extrude_temp: 170. cmd_SM_PRINT_PREEXTRUDE_FILAMENT falls back to 220 below it.
const MIN_EXTRUDE_TEMP = 170;
const PREEXTRUDE_FALLBACK_TEMP = 220;

// lava/fluidd.cfg [gcode_macro INNER_PREEXTRUDE_FILAMENT]
const PREEXTRUDE_LENGTH = 20;
const PREEXTRUDE_FEED = 360;
const PREEXTRUDE_RETRACT = 0.5;
const PREEXTRUDE_ACCEL = 10000;
const PREEXTRUDE_DWELL = 5;
// lava/fluidd.cfg [gcode_macro MOVE_TO_DISCARD_FILAMENT_POSITION]: X_OFFSET 3.5 for extruder, -1.5 otherwise; Y_OFFSET 50.5
const DISCARD_X_OFFSET_TOOL0 = 3.5;
const DISCARD_X_OFFSET_OTHER = -1.5;
const DISCARD_Y_OFFSET = 50.5;
// lava/fluidd.cfg INNER_CUTOFF_BASE_DISCARD / INNER_DISCARD_FILAMENT_BASE_DISCARD: SPEED default 5000;
// INNER_ROUGHLY_CLEAN_NOZZLE_BASE_DISCARD: SPEED default 10000. All three set M204 S10000.
const CUTOFF_FEED = 5000;
const CLEAN_FEED = 10000;
// INNER_DISCARD_FILAMENT_BASE_DISCARD moves Y by 5.5 + (random_pos % 6) * 0.5. random_pos starts at 1
// when the firmware boots and goes up by one on every discard, so its value at print start is only
// known when `waits.discardCounter` says so; otherwise the mean is used (the spread is under 0.03 s).
const DISCARD_Y_BASE = 5.5;
const DISCARD_Y_STEP = 0.5;
const DISCARD_Y_MEAN = 6.75;
// INNER_ROUGHLY_CLEAN_NOZZLE_BASE_DISCARD ACTION=4, written for extruder 0; X is mirrored for the others.
const CLEAN_ACTION_4: ReadonlyArray<readonly [number, number]> = [
  [0, 10],
  [-1, 15],
  [0, -15],
  [-1, 15],
  [0, -15],
  [-1, 15],
  [0, -15],
  [-1, 15],
  [-1, -8],
  [5, -7],
  [0, -10],
];
// lava/fluidd.cfg [gcode_macro PRINT_END] with lava/printer.cfg [gcode_macro _CLIENT_VARIABLE]:
// cancel_retract 2.0 at speed_retract 35 mm/s, then Z to 200 (or +5) at F2000, then G0 X5 Y5 F3000.
const END_RETRACT = 2.0;
const END_RETRACT_FEED = 35 * 60;
const END_LIFT_FEED = 2000;
const END_PARK_FEED = 3000;
const END_Z_MAX = 270.5;

/**
 * Commands read in the fork's source and found to take no time and leave the look-ahead
 * queue alone. The per-command evidence is in the README's flush table.
 */
const NO_OP = new Set([
  'EXCLUDE_OBJECT_START',
  'EXCLUDE_OBJECT_END',
  'EXCLUDE_OBJECT_DEFINE',
  'TIMELAPSE_TAKE_FRAME',
  'TIMELAPSE_START',
  'TIMELAPSE_STOP',
  'DEFECT_DETECTION_DETECT',
  'DEFECT_DETECTION_START',
  'SET_PRINT_STATS_INFO',
  'SET_PRINT_STATS_INFO_BASE',
  'SET_GCODE_VARIABLE',
  'SET_ACTION_CODE',
  'SET_PURIFIER_MODE',
  'SET_PAUSE_NEXT_LAYER',
  'SET_PAUSE_AT_LAYER',
  'SET_PRINT_AUTO_BED_LEVELING',
  'SET_TIME_LAPSE_CAMERA',
  'SET_LED',
  'RESPOND',
  'INNER_APPLY_FLOW_K',
  'INNER_PRINT_END',
  'TURN_OFF_HEATERS',
  'SET_GCODE_OFFSET',
  'SET_IDLE_TIMEOUT',
]);

/** Firmware routines that do take time but only run in the start block, where `waits.startBlock` covers them. */
const UNMODELLED = new Set([
  'BED_MESH_CALIBRATE',
  'SM_PRINT_AUTO_FEED',
  'SM_PRINT_FLOW_CALIBRATE',
  'SM_PRINT_EXTRUDER_PREHEAT',
  'SM_PRINT_CHECK_SWITCH_EXTRUDER',
  'ROUGHLY_CLEAN_NOZZLE',
  'ROUGHLY_CLEAN_NOZZLE_WITH_DISCARD',
  'FINELY_CLEAN_NOZZLE_STAGE_1',
  'FINELY_CLEAN_NOZZLE_STAGE_2',
  'DETECT_BED_PLATE',
  'DEFECT_DETECTION_DETECT_BED',
  'DEFECT_DETECT_NOODLE_FIRST',
  'WAIT_CHAMBER_TEMP',
  'RESUME',
  'CANCEL_PRINT',
]);

/** Stop the print until its owner resumes it (`[gcode_macro M600]` in lava/fluidd.cfg, `cmd_M25` in klippy/extras/virtual_sdcard.py). */
const PAUSES = new Set(['PAUSE', 'M600', 'M25']);

interface SavedState {
  absoluteCoord: boolean;
  absoluteExtrude: boolean;
  base: number[];
  last: number[];
  speed: number;
  speedFactor: number;
  extrudeFactor: number;
  accel: number;
  partFan: number;
  auxFan: number;
}

interface Thermal {
  temp: number;
  target: number;
  at: number;
}

type ResolvedDock = Required<MachineModel['toolChange']>;

/** Fill every optional field of a machine model from the stock U1. */
export function resolveMachine(machine?: MachineModel): MachineModel {
  const base = U1_MACHINE;
  if (!machine) return base;
  return {
    ...base,
    ...machine,
    extruder: { ...base.extruder, ...machine.extruder },
    toolChange: { ...base.toolChange, ...machine.toolChange },
    waits: { ...machine.waits },
  };
}

class Simulator {
  private readonly th: Toolhead;
  private readonly dock: ResolvedDock;
  private readonly waits: WaitModel;
  private readonly arcResolution: number;

  // GCodeMove state, named as in klippy/extras/gcode_move.py.
  private absoluteCoord = true;
  private absoluteExtrude = true;
  private readonly base = [0, 0, 0, 0];
  private readonly last = [0, 0, 0, 0];
  private speed = 25;
  private speedFactor = 1 / 60;
  private speedFactorBak = 1 / 60;
  private extrudeFactor = 1;
  private arcPlane = 0;
  private readonly saved = new Map<string, SavedState>();

  private tool = 0;
  private readonly eByTool: number[];
  private readonly preExtruded = new Array<boolean>(LOGICAL_TOOLS).fill(false);
  private readonly pressureAdvance: number[];
  private readonly smoothTime: number[];
  private readonly thermal: Thermal[];
  private partFan = 0;
  private auxFan = 0;
  private feature = KIND_OTHER;

  private readonly buckets: StatsAccumulator[] = [];
  private bucket: StatsAccumulator;
  private clock = 0;
  private inToolChange = false;
  // ToolHead print-time bookkeeping (min_restart_time, last_flush_time, step_gen_time,
  // kin_flush_delay), on the simulated clock.
  private minRestartTime = -Infinity;
  private lastFlushTime = -Infinity;
  private stepGenTime = -Infinity;
  private kinFlushDelay = SDS_CHECK_TIME;
  private batchStart = 0;
  // Seconds the clock has run on since the last move or dwell while the firmware's print_time
  // stood still (drain latency, heating): print_time = clock - stalled.
  private stalled = 0;
  private discardCounter: number | null;
  /** Start block: track state, queue nothing, count nothing. */
  private dry = false;
  private movedSinceDrain = false;
  private readonly runState: RunState = { phase: 0, change: 0, zDirection: 0 };
  private line = 0;
  private layerIndex = -1;

  private readonly pl = new Uint8Array(MAX_PARAMS);
  private readonly pv = new Float64Array(MAX_PARAMS);
  private pn = 0;

  private readonly toolChanges: ToolChangeResult[] = [];
  private readonly pauses: number[] = [];
  private lastToolChange: ToolChangeResult | null = null;
  private readonly warnings: SimWarning[] = [];
  private readonly warned = new Set<string>();
  /** One record for every move told to `moveHook`: a print has millions, and collecting them took longer than planning them. */
  private readonly told: PlannedMove = {
    line: 0,
    layer: -1,
    feature: 'other',
    origin: 'file',
    // Fractions, so the engine stores these as doubles from the first move on.
    startTime: 0.5,
    distance: 0.5,
    from: [0.5, 0.5, 0.5],
    delta: [0.5, 0.5, 0.5, 0.5],
    startV: 0.5,
    cruiseV: 0.5,
    endV: 0.5,
    accel: 0.5,
    accelT: 0.5,
    cruiseT: 0.5,
    decelT: 0.5,
    partFan: 0.5,
    auxFan: 0.5,
  };

  constructor(
    private readonly src: Uint8Array,
    private readonly index: GcodeIndex,
    private readonly machine: MachineModel,
    private readonly moveHook?: (move: PlannedMove) => void,
  ) {
    this.dock = machine.toolChange as ResolvedDock;
    this.waits = machine.waits;
    this.arcResolution = machine.arcResolution ?? 0.5;
    this.th = new Toolhead(
      {
        maxVelocity: machine.maxVelocity,
        maxAccel: machine.maxAccel,
        minCruiseRatio: machine.minCruiseRatio,
        squareCornerVelocity: machine.squareCornerVelocity,
        maxZVelocity: machine.maxZVelocity,
        maxZAccel: machine.maxZAccel,
        maxExtrudeOnlyVelocity: machine.extruder.maxExtrudeOnlyVelocity,
        maxExtrudeOnlyAccel: machine.extruder.maxExtrudeOnlyAccel,
        instantCornerVelocity: machine.extruder.instantCornerVelocity,
      },
      (move) => this.onMove(move),
    );
    this.th.beforeMoves = (first, restart) => this.beforeMoves(first, restart);
    this.th.afterMoves = () => this.advanceMoveTime(this.batchStart);
    const tools = this.dock.parkX.length;
    this.eByTool = new Array<number>(tools).fill(0);
    this.pressureAdvance = new Array<number>(tools).fill(machine.extruder.pressureAdvance ?? 0.02);
    this.smoothTime = new Array<number>(tools).fill(machine.extruder.pressureAdvanceSmoothTime ?? 0.04);
    this.updateKinFlushDelay();
    this.discardCounter = this.waits.discardCounter ?? null;
    const ambient = this.waits.ambientTemp ?? 25;
    this.thermal = [];
    for (let i = 0; i < tools; i++) this.thermal.push({ temp: ambient, target: 0, at: 0 });
    for (let i = 0; i < index.layers.length + 2; i++) this.buckets.push(new StatsAccumulator(EXPOSURE_BINS));
    this.bucket = this.buckets[0] as StatsAccumulator;
  }

  run(onProgress?: (fraction: number) => void): Simulation {
    const { index, src } = this;
    const total = Math.max(1, src.length);

    this.selectBucket(0);
    this.dry = true;
    this.execute(index.startBlock.byteStart, index.startBlock.byteEnd, 1);
    this.dry = false;
    this.finishStartBlock();

    for (const layer of index.layers) {
      this.selectBucket(layer.index + 1);
      this.layerIndex = layer.index;
      this.execute(layer.byteStart, layer.byteEnd, layer.lineStart);
      if (onProgress) onProgress(layer.byteEnd / total);
    }

    this.selectBucket(index.layers.length + 1);
    this.layerIndex = -1;
    if (index.layers.length > 0) {
      const lastLayer = index.layers[index.layers.length - 1];
      this.execute(index.endBlock.byteStart, index.endBlock.byteEnd, lastLayer ? lastLayer.lineEnd : 1);
    }
    this.th.flushLookahead();
    if (onProgress) onProgress(1);

    if (index.layers.length === 0) {
      this.warn('no-layers', 'The file has no ;LAYER_CHANGE line, so nothing was simulated.');
    }

    const start = (this.buckets[0] as StatsAccumulator).finish();
    const end = (this.buckets[index.layers.length + 1] as StatsAccumulator).finish();
    const layers: LayerResult[] = [];
    let startTime = start.time;
    for (const layer of index.layers) {
      const stats = (this.buckets[layer.index + 1] as StatsAccumulator).finish();
      layers.push({ ...layer, startTime, stats });
      startTime += stats.time;
    }
    return {
      index,
      machine: this.machine,
      bins: EXPOSURE_BINS,
      total: mergeStats([start, ...layers.map((layer) => layer.stats), end]),
      start,
      layers,
      end,
      toolChanges: this.toolChanges,
      pauses: this.pauses,
      warnings: this.warnings,
    };
  }

  private selectBucket(owner: number): void {
    this.bucket = this.buckets[owner] as StatsAccumulator;
    this.th.owner = owner;
  }

  /** The start block is not planned: its time is one constant and only its end state is kept. */
  private finishStartBlock(): void {
    const ambient = this.waits.ambientTemp ?? 25;
    this.bucket.addIdle(this.waits.startBlock, false, 0, 0);
    this.clock = this.waits.startBlock;
    for (const state of this.thermal) {
      // A tool with a target has had the whole start block to reach it; the others have cooled.
      state.temp = state.target > 0 ? state.target : ambient;
      state.at = this.clock;
    }
    this.movedSinceDrain = false;
    // Step generation has caught up with whatever the start block did.
    this.minRestartTime = this.clock - this.kinFlushDelay;
    this.lastFlushTime = this.minRestartTime - STEPCOMPRESS_FLUSH_TIME;
    this.stepGenTime = this.clock + this.kinFlushDelay;
  }

  // ---------------------------------------------------------------- accounting

  private onMove(move: Move): void {
    const bucket = this.buckets[move.owner] as StatsAccumulator;
    bucket.addMove(move, this.runState);
    if (this.moveHook) this.moveHook(this.tell(move));
    this.clock += move.accelT + move.cruiseT + move.decelT;
  }

  private tell(move: Move): PlannedMove {
    const told = this.told;
    const { from, delta } = told;
    told.line = move.line;
    told.layer = move.owner >= 1 && move.owner <= this.index.layers.length ? move.owner - 1 : -1;
    told.feature = move.kind === KIND_TOOL_CHANGE ? 'tool-change' : (FEATURES[move.kind] as FeatureKind);
    told.origin = ORIGINS[move.origin] as MoveOrigin;
    told.startTime = this.clock;
    told.distance = move.moveD;
    from[0] = move.startX;
    from[1] = move.startY;
    from[2] = move.startZ;
    delta[0] = move.axesD0;
    delta[1] = move.axesD1;
    delta[2] = move.axesD2;
    delta[3] = move.axesD3;
    told.startV = move.startV;
    told.cruiseV = move.cruiseV;
    told.endV = move.endV;
    told.accel = move.accel;
    told.accelT = move.accelT;
    told.cruiseT = move.cruiseT;
    told.decelT = move.decelT;
    told.partFan = move.partFan;
    told.auxFan = move.auxFan;
    return told;
  }

  private addIdle(seconds: number): void {
    if (!(seconds > 0)) return;
    this.bucket.addIdle(seconds, this.inToolChange, this.partFan, this.auxFan);
    this.clock += seconds;
  }

  private warn(code: string, message: string, key = ''): void {
    const id = `${code}:${key}`;
    if (this.warned.has(id)) return;
    this.warned.add(id);
    this.warnings.push({ code, message, line: this.line });
  }

  private setPartFan(duty: number): void {
    this.partFan = this.th.partFan = Math.max(0, Math.min(1, duty));
  }

  private setAuxFan(duty: number): void {
    this.auxFan = this.th.auxFan = Math.max(0, Math.min(1, duty));
  }

  // ---------------------------------------------------------------- toolhead helpers

  /**
   * `toolhead.wait_moves()`: plan to a stop and wait until the head has physically finished.
   * On the printer the next move then starts from an empty buffer, which costs `drainLatency`.
   */
  private drain(): void {
    this.th.flushLookahead();
    if (this.movedSinceDrain) {
      this.movedSinceDrain = false;
      this.stall(this.waits.drainLatency ?? 0);
    }
  }

  /** Wall-clock time that passes with nothing queued: the clock moves on, print_time does not. */
  private stall(seconds: number): void {
    if (!(seconds > 0)) return;
    this.addIdle(seconds);
    this.stalled += seconds;
  }

  /** `toolhead.dwell(delay)` */
  private dwell(seconds: number): void {
    this.lastMoveTime();
    const before = this.clock;
    if (seconds > 0) {
      this.addIdle(seconds);
      this.movedSinceDrain = true;
    }
    this.advanceMoveTime(before);
  }

  /** `toolhead.get_last_move_time()` */
  private lastMoveTime(): void {
    if (this.th.getLastMoveTime()) this.calcPrintTime(this.bucket, this.inToolChange, this.partFan, this.auxFan);
  }

  /** `toolhead.register_lookahead_callback(cb)`: with nothing queued the firmware asks for the last move time. */
  private lookaheadCallback(): void {
    if (this.th.pending === 0) this.lastMoveTime();
  }

  /**
   * `ToolHead._calc_print_time`: the next move cannot start before min_restart_time +
   * kin_flush_delay. The other bound of the firmware, estimated_print_time + BUFFER_TIME_START,
   * only bites after the queue has drained, and is what `drainLatency` has already added to the clock.
   */
  private calcPrintTime(bucket: StatsAccumulator, inToolChange: boolean, partFan: number, auxFan: number): void {
    const hold = this.minRestartTime + this.kinFlushDelay - this.clock;
    if (hold > 1e-9) {
      bucket.addIdle(hold, inToolChange, partFan, auxFan);
      this.clock += hold;
    }
  }

  private beforeMoves(first: Move, restart: boolean): void {
    if (restart) {
      this.calcPrintTime(this.buckets[first.owner] as StatsAccumulator, first.kind === KIND_TOOL_CHANGE, first.partFan, first.auxFan);
    }
    this.batchStart = this.clock;
  }

  /** `ToolHead._advance_move_time`, once print_time has moved on from `before`. */
  private advanceMoveTime(before: number): void {
    this.stalled = 0;
    const delay = this.kinFlushDelay + STEPCOMPRESS_FLUSH_TIME;
    this.stepGenTime = Math.max(this.stepGenTime, this.clock + this.kinFlushDelay);
    const flushTime = Math.max(this.lastFlushTime, before - delay);
    this.advanceFlushTime(Math.max(flushTime, this.clock - delay));
  }

  /** `ToolHead._advance_flush_time`: the part that moves min_restart_time. */
  private advanceFlushTime(flushTime: number): void {
    const time = Math.max(flushTime, this.lastFlushTime);
    const want = Math.min(time + STEPCOMPRESS_FLUSH_TIME, this.clock - this.stalled - this.kinFlushDelay);
    this.minRestartTime = Math.max(this.minRestartTime, want, time);
    this.lastFlushTime = time;
  }

  /**
   * `toolhead.flush_step_generation()`: plan to a stop and generate every step. Step generation
   * then stands kin_flush_delay past the last move, so the next move starts two delays late.
   */
  private flushStepGeneration(): void {
    this.th.flushLookahead();
    this.advanceFlushTime(this.stepGenTime);
    this.minRestartTime = Math.max(this.minRestartTime, this.clock - this.stalled);
  }

  /** `ToolHead.note_step_generation_scan_time` keeps the largest window any stepper needs. */
  private updateKinFlushDelay(): void {
    let delay = Math.max(SDS_CHECK_TIME, this.machine.inputShaperWindow ?? 0);
    for (let i = 0; i < this.pressureAdvance.length; i++) {
      if (this.pressureAdvance[i]) delay = Math.max(delay, (this.smoothTime[i] as number) * 0.5);
    }
    this.kinFlushDelay = delay;
  }

  /** `toolhead.set_accel(accel)` (fork addition): wait for moves, then change max_accel. */
  private setAccelWaiting(accel: number): void {
    if (accel < 0) return;
    this.drain();
    this.th.maxAccel = accel;
    this.th.calcJunctionDeviation();
  }

  /** `gcode_move.move_with_transform(last_position, speed)` */
  private queueMove(speed: number): void {
    const th = this.th;
    const last = this.last;
    const pos = th.pos;
    const x = last[0] as number;
    const y = last[1] as number;
    const z = last[2] as number;
    const e = last[3] as number;
    if (this.dry) {
      pos[0] = x;
      pos[1] = y;
      pos[2] = z;
      pos[3] = e;
      return;
    }
    if (this.inToolChange) {
      th.kind = KIND_TOOL_CHANGE;
    } else {
      const extruding = e > (pos[3] as number) && (x !== pos[0] || y !== pos[1] || z !== pos[2]);
      th.kind = extruding ? this.feature : KIND_TRAVEL;
    }
    th.line = this.line;
    th.move(x, y, z, e, speed);
    this.movedSinceDrain = true;
  }

  /** `toolhead.manual_move([x, y, None], speed)`; NaN stands for None. */
  private manualMove(x: number, y: number, speed: number): void {
    const th = this.th;
    const pos = th.pos;
    th.kind = this.inToolChange ? KIND_TOOL_CHANGE : KIND_TRAVEL;
    th.line = this.line;
    th.move(
      Number.isNaN(x) ? (pos[0] as number) : x,
      Number.isNaN(y) ? (pos[1] as number) : y,
      pos[2] as number,
      pos[3] as number,
      speed,
    );
    this.movedSinceDrain = true;
  }

  /** The `toolhead:manual_move` event: gcode_move.reset_last_position(). */
  private syncGcodePosition(): void {
    const pos = this.th.pos;
    for (let i = 0; i < 4; i++) this.last[i] = pos[i] as number;
  }

  // ---------------------------------------------------------------- line reader

  private execute(start: number, end: number, firstLine: number): void {
    const src = this.src;
    let pos = start;
    let line = firstLine - 1;
    while (pos < end) {
      line++;
      let eol = src.indexOf(LF, pos);
      if (eol < 0 || eol > end) eol = end;
      let s = pos;
      pos = eol + 1;
      while (s < eol && (src[s] === SPACE || src[s] === TAB)) s++;
      if (s >= eol) continue;
      const c = src[s] as number;
      if (c === CR) continue;
      if (c === SEMICOLON) {
        if (src[s + 1] === T && startsWith(src, s, eol, P_TYPE)) {
          this.feature = featureFromLabel(decode(src, s + P_TYPE.length, eol));
        }
        continue;
      }
      this.line = line;
      const upper = c & 0xdf;
      const c1 = s + 1 < eol ? (src[s + 1] as number) : 0;
      if (upper >= 65 && upper <= 90 && c1 >= 48 && c1 <= 57) {
        let p = s + 1;
        let code = 0;
        while (p < eol) {
          const d = src[p] as number;
          if (d < 48 || d > 57) break;
          code = code * 10 + (d - 48);
          p++;
        }
        if (p < eol && src[p] === 46) {
          // Sub-codes such as G92.1 are not registered by the firmware.
          this.unknown(decode(src, s, this.tokenEnd(s, eol)).toUpperCase());
          continue;
        }
        this.scanParams(p, eol);
        if (upper === 71) this.gCode(code);
        else if (upper === 77) this.mCode(code);
        else if (upper === T) this.selectTool(code);
        else this.unknown(String.fromCharCode(upper) + code);
      } else if ((upper >= 65 && upper <= 90) || c === 95) {
        const nameEnd = this.tokenEnd(s, eol);
        let stop = src.indexOf(SEMICOLON, nameEnd);
        if (stop < 0 || stop > eol) stop = eol;
        this.extended(decode(src, s, nameEnd).toUpperCase(), nameEnd, stop);
      } else {
        this.warn('parse-error', `Line ${line} is not a G-code command; it was skipped.`, 'line');
      }
    }
  }

  private tokenEnd(from: number, eol: number): number {
    const src = this.src;
    let p = from;
    while (p < eol) {
      const c = src[p] as number;
      if (c === SPACE || c === TAB || c === SEMICOLON || c === CR) break;
      p++;
    }
    return p;
  }

  /** Split `X1.5 Y-2 F3000` the way gcode.py does: a letter, then everything up to the next letter. */
  private scanParams(from: number, eol: number): void {
    const src = this.src;
    let p = from;
    let n = 0;
    while (p < eol && n < MAX_PARAMS) {
      const c = src[p] as number;
      if (c === SEMICOLON) break;
      const upper = c & 0xdf;
      if (upper >= 65 && upper <= 90) {
        p++;
        const valueStart = p;
        while (p < eol) {
          const v = src[p] as number;
          const vu = v & 0xdf;
          if ((vu >= 65 && vu <= 90) || v === SEMICOLON || v === 95) break;
          p++;
        }
        this.pl[n] = upper;
        this.pv[n] = parseNumber(src, valueStart, p);
        n++;
      } else {
        p++;
      }
    }
    this.pn = n;
  }

  /** Value of a parameter; NaN when it is absent or has no number. */
  private param(letter: number): number {
    for (let i = 0; i < this.pn; i++) {
      if (this.pl[i] === letter) return this.pv[i] as number;
    }
    return NaN;
  }

  private has(letter: number): boolean {
    for (let i = 0; i < this.pn; i++) {
      if (this.pl[i] === letter) return true;
    }
    return false;
  }

  private extendedParams(from: number, stop: number): Map<string, string> {
    const out = new Map<string, string>();
    const text = decode(this.src, from, stop).trim();
    if (text.length === 0) return out;
    for (const part of text.split(/\s+/)) {
      const eq = part.indexOf('=');
      if (eq > 0) out.set(part.slice(0, eq).toUpperCase(), part.slice(eq + 1));
    }
    return out;
  }

  private unknown(name: string): void {
    if (this.dry) return;
    if (PAUSES.has(name)) {
      if (this.layerIndex >= 0) this.pauses.push(this.layerIndex);
    } else if (UNMODELLED.has(name)) {
      this.warn('unmodelled-command', `${name} is a firmware routine the simulator does not time; it was counted as 0 s.`, name);
    } else {
      this.warn('unknown-command', `${name} is not a command the simulator knows; it was counted as 0 s.`, name);
    }
  }

  // ---------------------------------------------------------------- G and M codes

  private gCode(code: number): void {
    switch (code) {
      case 0:
      case 1:
        this.cmdG1();
        break;
      case 2:
        this.cmdArc(true);
        break;
      case 3:
        this.cmdArc(false);
        break;
      case 4: {
        // ToolHead.cmd_G4 reads P (milliseconds) only; `G4 S0` is a dwell of zero.
        const p = this.param(P);
        if (!this.dry) this.dwell(p > 0 ? p / 1000 : 0);
        break;
      }
      case 17:
        this.arcPlane = 0;
        break;
      case 18:
        this.arcPlane = 1;
        break;
      case 19:
        this.arcPlane = 2;
        break;
      case 21:
        break;
      case 28:
        if (!this.dry) {
          this.warn('unmodelled-command', 'G28 (homing) inside the print is not timed; it was counted as 0 s.', 'G28');
        }
        break;
      case 90:
        this.absoluteCoord = true;
        break;
      case 91:
        this.absoluteCoord = false;
        break;
      case 92:
        this.cmdG92();
        break;
      default:
        this.unknown(`G${code}`);
    }
  }

  /** GCodeMove.cmd_G1 */
  private cmdG1(): void {
    const last = this.last;
    const base = this.base;
    for (let i = 0; i < this.pn; i++) {
      const v = this.pv[i] as number;
      const letter = this.pl[i] as number;
      if (letter >= X && letter <= Z) {
        if (Number.isNaN(v)) {
          this.badNumber();
          continue;
        }
        const axis = letter - X;
        if (!this.absoluteCoord) last[axis] = (last[axis] as number) + v;
        else last[axis] = v + (base[axis] as number);
      } else if (letter === E) {
        if (Number.isNaN(v)) {
          this.badNumber();
          continue;
        }
        const scaled = v * this.extrudeFactor;
        if (!this.absoluteCoord || !this.absoluteExtrude) last[3] = (last[3] as number) + scaled;
        else last[3] = scaled + (base[3] as number);
      } else if (letter === F) {
        if (v > 0) this.speed = v * this.speedFactor;
        else this.warn('invalid-speed', 'A move has F <= 0; the firmware rejects it. The previous feed rate was kept.', 'F');
      }
    }
    this.queueMove(this.speed);
  }

  private badNumber(): void {
    this.warn('parse-error', 'A move parameter is not a number; the firmware rejects the line. The parameter was ignored.', 'number');
  }

  /** ArcSupport._cmd_inner and planArc from klippy/extras/gcode_arcs.py */
  private cmdArc(clockwise: boolean): void {
    if (!this.absoluteCoord) {
      this.warn('arc-rejected', 'G2/G3 in relative mode is rejected by the firmware; it was skipped.', 'relative');
      return;
    }
    if (this.has(R)) {
      this.warn('arc-rejected', 'G2/G3 with R is rejected by the firmware; it was skipped.', 'R');
      return;
    }
    const last = this.last;
    const base = this.base;
    const current = [
      (last[0] as number) - (base[0] as number),
      (last[1] as number) - (base[1] as number),
      (last[2] as number) - (base[2] as number),
      ((last[3] as number) - (base[3] as number)) / this.extrudeFactor,
    ];
    const target = [this.paramOr(X, current[0] as number), this.paramOr(Y, current[1] as number), this.paramOr(Z, current[2] as number)];
    let offset0: number;
    let offset1: number;
    let alpha = 0;
    let beta = 1;
    let helical = 2;
    if (this.arcPlane === 1) {
      offset0 = this.paramOr(I, 0);
      offset1 = this.paramOr(K, 0);
      beta = 2;
      helical = 1;
    } else if (this.arcPlane === 2) {
      offset0 = this.paramOr(J, 0);
      offset1 = this.paramOr(K, 0);
      alpha = 1;
      beta = 2;
      helical = 0;
    } else {
      offset0 = this.paramOr(I, 0);
      offset1 = this.paramOr(J, 0);
    }
    if (!(offset0 || offset1)) {
      this.warn('arc-rejected', 'G2/G3 without an I/J/K offset is rejected by the firmware; it was skipped.', 'offset');
      return;
    }
    const asE = this.param(E);
    const asF = this.param(F);

    let rP = -offset0;
    let rQ = -offset1;
    const centerP = (current[alpha] as number) - rP;
    const centerQ = (current[beta] as number) - rQ;
    const rtAlpha = (target[alpha] as number) - centerP;
    const rtBeta = (target[beta] as number) - centerQ;
    let angularTravel = Math.atan2(rP * rtBeta - rQ * rtAlpha, rP * rtAlpha + rQ * rtBeta);
    if (angularTravel < 0) angularTravel += 2 * Math.PI;
    if (clockwise) angularTravel -= 2 * Math.PI;
    if (angularTravel === 0 && current[alpha] === target[alpha] && current[beta] === target[beta]) {
      angularTravel = 2 * Math.PI;
    }
    const linearTravel = (target[helical] as number) - (current[helical] as number);
    const radius = Math.hypot(rP, rQ);
    const flatMm = radius * angularTravel;
    const mmOfTravel = linearTravel ? Math.hypot(flatMm, linearTravel) : Math.abs(flatMm);
    const segments = Math.max(1, Math.floor(mmOfTravel / this.arcResolution));
    const thetaPerSegment = angularTravel / segments;
    const linearPerSegment = linearTravel / segments;

    let eBase = 0;
    let ePerMove = 0;
    if (!Number.isNaN(asE)) {
      if (this.absoluteExtrude) eBase = current[3] as number;
      ePerMove = (asE - eBase) / segments;
    }
    const coord = [0, 0, 0];
    for (let i = 1; i <= segments; i++) {
      if (i < segments) {
        const cosTi = Math.cos(i * thetaPerSegment);
        const sinTi = Math.sin(i * thetaPerSegment);
        rP = -offset0 * cosTi + offset1 * sinTi;
        rQ = -offset0 * sinTi - offset1 * cosTi;
        coord[alpha] = centerP + rP;
        coord[beta] = centerQ + rQ;
        coord[helical] = (current[helical] as number) + i * linearPerSegment;
      } else {
        coord[0] = target[0] as number;
        coord[1] = target[1] as number;
        coord[2] = target[2] as number;
      }
      // Each segment goes through cmd_G1 with absolute X, Y, Z.
      last[0] = (coord[0] as number) + (base[0] as number);
      last[1] = (coord[1] as number) + (base[1] as number);
      last[2] = (coord[2] as number) + (base[2] as number);
      if (ePerMove) {
        const scaled = (eBase + ePerMove) * this.extrudeFactor;
        if (!this.absoluteExtrude) last[3] = (last[3] as number) + scaled;
        else {
          last[3] = scaled + (base[3] as number);
          eBase += ePerMove;
        }
      }
      if (asF > 0) this.speed = asF * this.speedFactor;
      this.queueMove(this.speed);
    }
  }

  private paramOr(letter: number, fallback: number): number {
    const v = this.param(letter);
    return Number.isNaN(v) ? fallback : v;
  }

  /** GCodeMove.cmd_G92: moves the G-code origin, touches neither the toolhead nor the queue. */
  private cmdG92(): void {
    let any = false;
    for (let i = 0; i < this.pn; i++) {
      const letter = this.pl[i] as number;
      let offset = this.pv[i] as number;
      if (Number.isNaN(offset)) continue;
      let axis = -1;
      if (letter >= X && letter <= Z) axis = letter - X;
      else if (letter === E) axis = 3;
      if (axis < 0) continue;
      if (axis === 3) offset *= this.extrudeFactor;
      this.base[axis] = (this.last[axis] as number) - offset;
      any = true;
    }
    if (!any) {
      for (let i = 0; i < 4; i++) this.base[i] = this.last[i] as number;
    }
  }

  private mCode(code: number): void {
    switch (code) {
      case 82:
        this.absoluteExtrude = true;
        break;
      case 83:
        this.absoluteExtrude = false;
        break;
      case 84:
      case 18:
        if (!this.dry) this.motorOff();
        break;
      case 104:
        this.setHotend(false);
        break;
      case 109:
        this.setHotend(true);
        break;
      case 106: {
        const s = this.param(S);
        const duty = (Number.isNaN(s) ? 255 : s) / 255;
        this.setFan(duty);
        break;
      }
      case 107:
        this.setFan(0);
        break;
      case 190:
        if (!this.dry && this.param(S) > 0) {
          this.warn('unmodelled-wait', 'M190 (wait for the bed) inside the print is not timed; it was counted as 0 s.', 'M190');
        }
        break;
      case 204:
        this.cmdM204();
        break;
      case 220:
        this.cmdM220();
        break;
      case 221: {
        // GCodeMove.cmd_M221
        const s = this.param(S);
        const factor = (Number.isNaN(s) ? 100 : s) / 100;
        if (!(factor > 0)) break;
        const eValue = ((this.last[3] as number) - (this.base[3] as number)) / this.extrudeFactor;
        this.base[3] = (this.last[3] as number) - eValue * factor;
        this.extrudeFactor = factor;
        break;
      }
      case 400:
        if (!this.dry) this.drain();
        break;
      case 73:
      case 105:
      case 117:
      case 118:
      case 140:
        break;
      default:
        this.unknown(`M${code}`);
    }
  }

  /** StepperEnable.motor_off dwells DISABLE_STALL_TIME before and after it switches the drivers off. */
  private motorOff(): void {
    this.dwell(DISABLE_STALL_TIME);
    this.lastMoveTime();
    this.dwell(DISABLE_STALL_TIME);
  }

  /** PrinterFan.cmd_M106 / cmd_M107: no P is the part fan, P2 the auxiliary fan ([fan] aux_cool_fan_id: 2). */
  private setFan(duty: number): void {
    if (!this.has(P)) this.setPartFan(duty);
    else if (this.param(P) === 2) this.setAuxFan(duty);
  }

  /** ToolHead.cmd_M204 */
  private cmdM204(): void {
    let accel = this.param(S);
    if (!(accel > 0)) {
      const p = this.param(P);
      const t = this.param(T);
      if (!(p > 0) || !(t > 0)) {
        if (!this.dry) this.warn('invalid-m204', 'M204 without a usable S (or P and T) is ignored by the firmware.', 'M204');
        return;
      }
      accel = Math.min(p, t);
    }
    this.th.maxAccel = accel;
    this.th.calcJunctionDeviation();
  }

  /** GCodeMove.cmd_M220 with the fork's R (restore) and B (back up) forms. */
  private cmdM220(): void {
    const oldSpeedFactor = this.speedFactor;
    if (this.has(R)) {
      this.speed = (this.speed / this.speedFactor) * this.speedFactorBak;
      this.speedFactor = this.speedFactorBak;
    }
    if (this.has(B)) this.speedFactorBak = oldSpeedFactor;
    if (this.has(S)) {
      const s = this.param(S);
      const value = (Number.isNaN(s) ? 100 : s) / (60 * 100);
      if (value > 0) {
        this.speed = (this.speed / this.speedFactor) * value;
        this.speedFactor = value;
      }
    }
  }

  // ---------------------------------------------------------------- heaters

  private advanceThermal(tool: number): Thermal {
    const state = this.thermal[tool] as Thermal;
    const dt = this.clock - state.at;
    state.at = this.clock;
    if (state.temp < state.target) {
      const rate = this.waits.hotendHeatRate;
      state.temp = Number.isFinite(rate) ? Math.min(state.target, state.temp + rate * dt) : state.target;
    } else if (state.temp > state.target) {
      const rate = this.waits.hotendCoolRate ?? 0;
      const floor = Math.max(state.target, this.waits.ambientTemp ?? 25);
      if (rate > 0 && state.temp > floor) state.temp = Math.max(floor, state.temp - rate * dt);
    }
    return state;
  }

  /**
   * PrinterHeaters.set_temperature. Returns the seconds waited. The firmware only stops the
   * head (get_last_move_time in _wait_for_temperature) when the heater really is busy.
   */
  private heat(tool: number, target: number, wait: boolean): number {
    if (tool < 0 || tool >= this.thermal.length) return 0;
    const state = this.advanceThermal(tool);
    state.target = target;
    if (this.dry) {
      if (wait && target > 0) state.temp = target;
      return 0;
    }
    // set_temperature registers a look-ahead callback before anything else.
    this.lookaheadCallback();
    const rate = this.waits.hotendHeatRate;
    if (!Number.isFinite(rate)) {
      if (target > state.temp) state.temp = target;
      return 0;
    }
    if (!wait || !(target > 0) || state.temp >= target - PID_SETTLE_DELTA) return 0;
    const seconds = rate > 0 ? (target - state.temp) / rate : 0;
    this.drain();
    this.stall(seconds);
    state.temp = target;
    state.at = this.clock;
    return seconds;
  }

  /** PrinterExtruder.cmd_M104 / cmd_M109. Logical tools are taken to map 1:1 onto toolheads. */
  private setHotend(wait: boolean): void {
    const s = this.param(S);
    const t = this.param(T);
    this.heat(Number.isNaN(t) ? this.tool : t, Number.isNaN(s) ? 0 : s, wait);
  }

  // ---------------------------------------------------------------- tool change

  /**
   * `T<n>`: PrinterExtruder._cmd_SWITCH_EXTRUDER. Parks the current toolhead and picks the
   * next one with the dock positions and speeds of lava/printer.cfg, at switch_accel.
   */
  private selectTool(n: number): void {
    const dock = this.dock;
    if (n >= dock.parkX.length) {
      if (!this.dry) {
        this.warn('tool-not-mapped', `T${n} is a logical tool the firmware maps at print time; the simulator did not move for it.`, `T${n}`);
      }
      return;
    }
    if (this.dry) {
      this.tool = n;
      return;
    }
    this.drain();
    if (n === this.tool) {
      // The `finally` block still switches the driver supplies through look-ahead callbacks.
      this.lookaheadCallback();
      return;
    }

    const th = this.th;
    const from = this.tool;
    const startClock = this.clock;
    const savedFan = this.partFan;
    const savedAccel = th.maxAccel;
    const outerOrigin = th.origin;
    if (outerOrigin === ORIGIN_FILE) th.origin = ORIGIN_TOOL_CHANGE;
    this.inToolChange = true;
    // print_fan.fan.set_speed_from_command(0): the part fan is off while the heads are swapped.
    this.setPartFan(0);

    if (dock.switchAccel !== th.maxAccel) this.setAccelWaiting(dock.switchAccel);
    this.parkMoves(from);
    this.drain();

    if (dock.switchAccel !== th.maxAccel) this.setAccelWaiting(dock.switchAccel);
    this.pickMoves(n);
    this.drain();

    this.syncGcodePosition();
    // vref_sw._set_pin through register_lookahead_callback, for every toolhead
    this.lookaheadCallback();
    if (savedAccel !== th.maxAccel) this.setAccelWaiting(savedAccel);
    // toolhead.flush_step_generation(); toolhead.set_extruder(self, self.last_position)
    this.flushStepGeneration();
    this.eByTool[from] = th.pos[3] as number;
    th.pos[3] = this.eByTool[n] as number;
    this.tool = n;
    // extruder:activate_extruder -> GCodeMove._handle_activate_extruder
    this.syncGcodePosition();
    this.extrudeFactor = 1;
    this.base[3] = this.last[3] as number;
    if (savedFan > 0) this.setPartFan(savedFan);
    this.stall(this.waits.toolChangeOverhead);
    this.inToolChange = false;
    th.origin = outerOrigin;

    this.bucket.toolChanges++;
    const dockTime = this.clock - startClock;
    const result: ToolChangeResult = {
      layer: this.layerIndex,
      line: this.line,
      fromTool: from,
      toTool: n,
      startTime: startClock,
      duration: dockTime,
      dockTime,
      preExtrudeTime: 0,
      heatWaitTime: 0,
    };
    this.lastToolChange = result;
    if (this.layerIndex >= 0) this.toolChanges.push(result);
  }

  private parkMoves(tool: number): void {
    const dock = this.dock;
    const grab = dock.grabDir[tool] ?? false;
    const parkX = dock.parkX[tool] as number;
    const fast = dock.fastMoveSpeed;
    const slow = dock.slowMoveSpeed;
    const xMove = parkX + (grab ? 1 : -1) * (dock.horizontalMoveX - dock.retractXDist);
    const xApproach = xMove + (grab ? -1 : 1) * 0.5;
    if ((this.th.pos[1] as number) > dock.idleY) {
      this.manualMove(NaN, dock.idleY, fast);
      this.manualMove(xApproach, NaN, fast);
      this.manualMove(xMove, NaN, fast);
    } else {
      this.manualMove(xApproach, NaN, fast);
      this.manualMove(xMove, NaN, fast);
      this.manualMove(NaN, dock.idleY, fast);
    }
    const yMove = Math.max(dock.parkY - dock.insertionBufferDist, dock.idleY);
    this.manualMove(NaN, yMove, fast);
    this.manualMove(NaN, dock.parkY, slow);
    this.manualMove(parkX, NaN, slow);
    this.manualMove(NaN, dock.idleY, fast);
  }

  private pickMoves(tool: number): void {
    const dock = this.dock;
    const grab = dock.grabDir[tool] ?? false;
    const parkX = dock.parkX[tool] as number;
    const fast = dock.fastMoveSpeed;
    const xApproach = parkX + (grab ? -1 : 1) * 0.5;
    if ((this.th.pos[1] as number) > dock.idleY) {
      this.manualMove(NaN, dock.idleY, fast);
      this.manualMove(xApproach, NaN, fast);
      this.manualMove(parkX, NaN, fast);
    } else {
      this.manualMove(xApproach, NaN, fast);
      this.manualMove(parkX, NaN, fast);
      this.manualMove(NaN, dock.idleY, fast);
    }
    const yMove = Math.max(dock.parkY - dock.insertionBufferDist, dock.idleY);
    this.manualMove(NaN, yMove, fast);
    this.manualMove(NaN, dock.parkY, dock.slowMoveSpeed);
    const xGrab = parkX + (grab ? 1 : -1) * dock.horizontalMoveX;
    this.manualMove(xGrab, NaN, dock.grabSpeed);
    this.manualMove(xGrab + (grab ? -1 : 1) * dock.retractXDist, NaN, dock.grabSpeed);
    this.manualMove(NaN, dock.idleY, fast);
  }

  /**
   * PrinterExtruder.cmd_MOVE_TO_XY_IDLE_POSITION. Registered once per toolhead
   * (MOVE_TO_XY_IDLE_POSITION_EXTRUDER, ..._EXTRUDER1, ...), but every one of them moves the
   * toolhead that is on the carriage.
   */
  private moveToXyIdle(xOffset: number, yOffset: number, params?: Map<string, string>): void {
    const dock = this.dock;
    const th = this.th;
    const tool = this.tool;
    const grab = dock.grabDir[tool] ?? false;
    let xIdle = (dock.parkX[tool] as number) + (grab ? 1 : -1) * (dock.horizontalMoveX - dock.retractXDist);
    if (tool === 0) xIdle -= 2;
    const given = (key: string): number => (params?.has(key) ? Number(params.get(key)) : NaN);
    const asked = given('SPEED');
    const speed = asked > 0 ? asked : dock.idleMoveSpeed;
    const accel = given('ACCEL');
    const zOffset = given('Z_OFFSET');
    this.drain();
    const pos = th.pos;
    const x = xIdle + xOffset;
    const y = dock.idleY + yOffset;
    if (pos[0] === x && pos[1] === y) return;
    const oldAccel = th.maxAccel;
    if (accel > 0) {
      th.maxAccel = accel;
      th.calcJunctionDeviation();
    }
    if (!Number.isNaN(zOffset)) {
      th.kind = this.inToolChange ? KIND_TOOL_CHANGE : KIND_TRAVEL;
      th.line = this.line;
      th.move(pos[0] as number, pos[1] as number, (pos[2] as number) + zOffset, pos[3] as number, speed);
    }
    if ((pos[1] as number) > dock.idleY) {
      this.manualMove(NaN, dock.idleY, speed);
      this.manualMove(x, NaN, speed);
      this.manualMove(NaN, y, speed);
    } else {
      this.manualMove(x, NaN, speed);
      this.manualMove(NaN, y, speed);
    }
    th.maxAccel = oldAccel;
    th.calcJunctionDeviation();
    this.syncGcodePosition();
    this.drain();
  }

  private relativeMove(dx: number, dy: number): void {
    this.last[0] = (this.last[0] as number) + dx;
    this.last[1] = (this.last[1] as number) + dy;
    this.queueMove(this.speed);
  }

  private saveState(): SavedState {
    return {
      absoluteCoord: this.absoluteCoord,
      absoluteExtrude: this.absoluteExtrude,
      base: this.base.slice(),
      last: this.last.slice(),
      speed: this.speed,
      speedFactor: this.speedFactor,
      extrudeFactor: this.extrudeFactor,
      accel: this.th.maxAccel,
      partFan: this.partFan,
      auxFan: this.auxFan,
    };
  }

  /**
   * GCodeMove.cmd_RESTORE_GCODE_STATE. The fork does not restore base_position, restores the fans,
   * and without MOVE ends in toolhead.set_accel, which waits for the queue to drain.
   */
  private restoreState(state: SavedState, params?: Map<string, string>): void {
    const th = this.th;
    const last = this.last;
    const base = this.base;
    this.setPartFan(state.partFan);
    this.setAuxFan(state.auxFan);
    this.absoluteCoord = state.absoluteCoord;
    this.absoluteExtrude = state.absoluteExtrude;
    this.speed = state.speed;
    this.speedFactor = state.speedFactor;
    this.extrudeFactor = state.extrudeFactor;
    base[3] = (base[3] as number) + ((last[3] as number) - (state.last[3] as number));
    if (params && Number(params.get('MOVE') ?? 0) !== 0) {
      const moveSpeed = Number(params.get('MOVE_SPEED'));
      const moveAccel = Number(params.get('MOVE_ACCEL'));
      const extrude = Number(params.get('EXTRUDE') ?? 0);
      const speed = moveSpeed > 0 ? moveSpeed : this.speed;
      th.maxAccel = moveAccel > 0 ? moveAccel : state.accel;
      th.calcJunctionDeviation();
      for (let axis = 0; axis < 2; axis++) {
        last[axis] = (state.last[axis] as number) - (state.base[axis] as number) + (base[axis] as number);
      }
      if (Number(params.get('XY_FIRST') ?? 0) !== 0) this.queueMove(speed);
      last[2] = (state.last[2] as number) - (state.base[2] as number) + (base[2] as number);
      this.queueMove(speed);
      if (extrude > 0) last[3] = (last[3] as number) + Math.min(extrude, 20);
      this.queueMove(speed);
      th.maxAccel = state.accel;
      th.calcJunctionDeviation();
    } else if (!this.dry) {
      this.setAccelWaiting(state.accel);
    } else {
      th.maxAccel = state.accel;
      th.calcJunctionDeviation();
    }
  }

  /**
   * SM_PRINT_PREEXTRUDE_FILAMENT: PrintStats.cmd_SM_PRINT_PREEXTRUDE_FILAMENT, which runs the
   * INNER_PREEXTRUDE_FILAMENT macro of lava/fluidd.cfg once per tool and print.
   */
  private preExtrude(params: Map<string, string>): void {
    const index = Number(params.get('INDEX'));
    if (!Number.isInteger(index) || index < 0 || index >= LOGICAL_TOOLS) {
      if (!this.dry) this.warn('invalid-preextrude', 'SM_PRINT_PREEXTRUDE_FILAMENT needs INDEX; the firmware rejects the line.', 'index');
      return;
    }
    const force = Number(params.get('FORCE') ?? 0) !== 0;
    // Returns before touching the toolhead, so a repeat does not even stop the head.
    if (!force && this.preExtruded[index]) return;
    if (this.dry) {
      this.preExtruded[index] = true;
      if (this.discardCounter !== null) this.discardCounter++;
      return;
    }
    if (index >= this.dock.parkX.length) {
      this.warn('tool-not-mapped', `Pre-extrude for logical tool ${index} depends on the print's tool mapping; it was counted as 0 s.`, `P${index}`);
      return;
    }

    const th = this.th;
    th.origin = ORIGIN_PRE_EXTRUDE;
    this.drain();
    if (this.tool !== index) {
      this.selectTool(index);
      this.drain();
    }
    const change = this.lastToolChange !== null && this.lastToolChange.toTool === index ? this.lastToolChange : null;
    const startClock = this.clock;
    this.inToolChange = true;

    let temp = Number(params.get('TEMP'));
    if (!params.has('TEMP') || Number.isNaN(temp)) {
      temp = (this.thermal[this.tool] as Thermal).target;
      if (temp < MIN_EXTRUDE_TEMP) temp = PREEXTRUDE_FALLBACK_TEMP;
    }

    const saved = this.saveState();
    this.moveToXyIdle(this.tool === 0 ? DISCARD_X_OFFSET_TOOL0 : DISCARD_X_OFFSET_OTHER, DISCARD_Y_OFFSET);
    th.maxAccel = PREEXTRUDE_ACCEL;
    th.calcJunctionDeviation();
    const heatWait = this.heat(this.tool, Math.trunc(temp), true);
    this.absoluteExtrude = false;
    this.speed = PREEXTRUDE_FEED * this.speedFactor;
    this.last[3] = (this.last[3] as number) + PREEXTRUDE_LENGTH * this.extrudeFactor;
    this.queueMove(this.speed);
    this.last[3] = (this.last[3] as number) - PREEXTRUDE_RETRACT * this.extrudeFactor;
    this.queueMove(this.speed);
    this.drain();
    this.setPartFan(1);
    this.dwell(PREEXTRUDE_DWELL);
    this.drain();

    // INNER_CUTOFF_BASE_DISCARD
    const mirror = this.tool === 0 ? 1 : -1;
    this.absoluteCoord = false;
    this.speed = CUTOFF_FEED * this.speedFactor;
    this.relativeMove(0, -1);
    for (let i = 0; i < 3; i++) {
      this.relativeMove(-9.5 * mirror, 0);
      this.relativeMove(9.5 * mirror, 0);
    }
    this.relativeMove(0, 1);
    // INNER_ROUGHLY_CLEAN_NOZZLE_BASE_DISCARD ACTION=4
    this.speed = CLEAN_FEED * this.speedFactor;
    for (const [dx, dy] of CLEAN_ACTION_4) this.relativeMove(dx * mirror, dy);
    // INNER_DISCARD_FILAMENT_BASE_DISCARD
    this.speed = CUTOFF_FEED * this.speedFactor;
    let discardY = DISCARD_Y_MEAN;
    if (this.discardCounter !== null) {
      discardY = DISCARD_Y_BASE + (this.discardCounter % 6) * DISCARD_Y_STEP;
      this.discardCounter++;
    }
    this.relativeMove(0, -discardY);
    for (let i = 0; i < 2; i++) {
      this.relativeMove(-10 * mirror, 0);
      this.relativeMove(10 * mirror, 0);
    }
    this.relativeMove(0, discardY);

    this.moveToXyIdle(0, 0);
    this.setPartFan(0);
    this.restoreState(saved);
    this.drain();
    this.preExtruded[index] = true;
    this.inToolChange = false;
    th.origin = ORIGIN_FILE;

    const seconds = this.clock - startClock;
    if (change) {
      change.preExtrudeTime += seconds;
      change.heatWaitTime += heatWait;
      change.duration += seconds;
    }
  }

  /** lava/fluidd.cfg [gcode_macro PRINT_END]: retract, lift, park the toolhead, move to X5 Y5. */
  private printEnd(): void {
    if (this.dry) return;
    const dock = this.dock;
    const th = this.th;
    th.origin = ORIGIN_PRINT_END;
    // Jinja reads gcode_position before any line of the macro runs.
    const z = (this.last[2] as number) - (this.base[2] as number);
    this.speed = (this.speed / this.speedFactor) / 60;
    this.speedFactor = 1 / 60;
    const wasAbsoluteExtrude = this.absoluteExtrude;
    this.absoluteExtrude = false;
    this.speed = END_RETRACT_FEED * this.speedFactor;
    this.last[3] = (this.last[3] as number) - END_RETRACT * this.extrudeFactor;
    this.queueMove(this.speed);
    this.absoluteExtrude = wasAbsoluteExtrude;
    this.speed = END_LIFT_FEED * this.speedFactor;
    if (z < 195) {
      this.last[2] = 200 + (this.base[2] as number);
    } else if (z < 265) {
      this.last[2] = (this.last[2] as number) + 5;
    } else {
      const lift = z < END_Z_MAX - 2 ? 2 : z < END_Z_MAX ? END_Z_MAX - z : 0;
      this.last[2] = (this.last[2] as number) + lift;
    }
    this.queueMove(this.speed);
    this.absoluteCoord = true;
    this.drain();

    // PARK_EXTRUDER: the park half of _cmd_SWITCH_EXTRUDER.
    const savedAccel = th.maxAccel;
    this.inToolChange = true;
    this.setPartFan(0);
    if (dock.switchAccel !== th.maxAccel) this.setAccelWaiting(dock.switchAccel);
    this.parkMoves(this.tool);
    this.drain();
    this.syncGcodePosition();
    if (savedAccel !== th.maxAccel) this.setAccelWaiting(savedAccel);
    this.inToolChange = false;

    this.speed = END_PARK_FEED * this.speedFactor;
    this.last[0] = 5 + (this.base[0] as number);
    this.last[1] = 5 + (this.base[1] as number);
    this.queueMove(this.speed);
    this.setPartFan(0);
    this.setAuxFan(0);
    for (let tool = 0; tool < this.thermal.length; tool++) this.advanceThermal(tool).target = 0;
    this.motorOff();
    th.origin = ORIGIN_FILE;
  }

  // ---------------------------------------------------------------- extended commands

  private extended(name: string, from: number, stop: number): void {
    switch (name) {
      case 'SET_VELOCITY_LIMIT':
        this.setVelocityLimit(this.extendedParams(from, stop));
        return;
      case 'SET_MAX_Z_ACCEL': {
        // ToolHead.cmd_SET_MAX_Z_ACCEL: no range check in the firmware either.
        const a = Number(this.extendedParams(from, stop).get('A'));
        if (!Number.isNaN(a)) this.th.maxZAccel = a;
        return;
      }
      case 'SET_MAX_Z_VELOCITY': {
        const v = Number(this.extendedParams(from, stop).get('V'));
        if (!Number.isNaN(v)) this.th.maxZVelocity = v;
        return;
      }
      case 'SET_MAX_E_ACCEL': {
        const a = Number(this.extendedParams(from, stop).get('A'));
        if (!Number.isNaN(a)) this.th.maxEAccel = a;
        return;
      }
      case 'SET_MAX_E_VELOCITY': {
        const v = Number(this.extendedParams(from, stop).get('V'));
        if (!Number.isNaN(v)) this.th.maxEVelocity = v;
        return;
      }
      case 'SET_Z_JUNCTION_DV': {
        const params = this.extendedParams(from, stop);
        const dv = Number(params.get('DV'));
        const enable = Number(params.get('ENABLE'));
        const minDz = Number(params.get('MIN_DZ'));
        if (dv >= 0) this.th.zJunctionDv = dv;
        if (enable === 0 || enable === 1) this.th.zJunctionDvEnable = enable === 1;
        if (minDz >= 0) this.th.zJunctionMinDz = minDz;
        return;
      }
      case 'SET_PRESSURE_ADVANCE':
        this.setPressureAdvance(this.extendedParams(from, stop));
        return;
      case 'SM_PRINT_PREEXTRUDE_FILAMENT':
        this.preExtrude(this.extendedParams(from, stop));
        return;
      case 'PRINT_START':
        // lava/fluidd.cfg [gcode_macro PRINT_START] ends with G92 E0 and M220 S100.
        this.base[3] = this.last[3] as number;
        this.speed = (this.speed / this.speedFactor) / 60;
        this.speedFactor = 1 / 60;
        return;
      case 'PRINT_END':
        this.printEnd();
        return;
      case 'SAVE_GCODE_STATE':
        this.saved.set(this.extendedParams(from, stop).get('NAME') ?? 'default', this.saveState());
        return;
      case 'RESTORE_GCODE_STATE': {
        const params = this.extendedParams(from, stop);
        const state = this.saved.get(params.get('NAME') ?? 'default');
        if (!state) {
          if (!this.dry) this.warn('unknown-state', 'RESTORE_GCODE_STATE names a state that was never saved; the firmware rejects it.', 'restore');
          return;
        }
        this.restoreState(state, params);
        return;
      }
      case 'MOVE_TO_DISCARD_FILAMENT_POSITION':
        // lava/fluidd.cfg macro: the idle-position command with fixed offsets and the caller's other parameters.
        if (!this.dry) {
          this.moveToXyIdle(
            this.tool === 0 ? DISCARD_X_OFFSET_TOOL0 : DISCARD_X_OFFSET_OTHER,
            DISCARD_Y_OFFSET,
            this.extendedParams(from, stop),
          );
        }
        return;
      default:
        if (/^MOVE_TO_XY_IDLE_POSITION_EXTRUDER\d*$/.test(name)) {
          if (!this.dry) {
            const params = this.extendedParams(from, stop);
            this.moveToXyIdle(Number(params.get('X_OFFSET') ?? 0) || 0, Number(params.get('Y_OFFSET') ?? 0) || 0, params);
          }
          return;
        }
        if (NO_OP.has(name)) return;
        this.unknown(name);
    }
  }

  /** ToolHead.cmd_SET_VELOCITY_LIMIT. It does not touch moves already queued. */
  private setVelocityLimit(params: Map<string, string>): void {
    const th = this.th;
    const number = (key: string): number | null => {
      const raw = params.get(key);
      if (raw === undefined) return null;
      const value = Number(raw);
      return Number.isNaN(value) ? null : value;
    };
    const maxVelocity = number('VELOCITY');
    const maxAccel = number('ACCEL');
    const squareCornerVelocity = number('SQUARE_CORNER_VELOCITY');
    let minCruiseRatio = number('MINIMUM_CRUISE_RATIO');
    if (
      (maxVelocity !== null && !(maxVelocity > 0)) ||
      (maxAccel !== null && !(maxAccel > 0)) ||
      (squareCornerVelocity !== null && squareCornerVelocity < 0) ||
      (minCruiseRatio !== null && (minCruiseRatio < 0 || minCruiseRatio >= 1))
    ) {
      if (!this.dry) this.warn('invalid-limit', 'SET_VELOCITY_LIMIT has a value the firmware rejects; the line was ignored.', 'limit');
      return;
    }
    if (minCruiseRatio === null) {
      const accelToDecel = number('ACCEL_TO_DECEL');
      if (accelToDecel !== null) {
        if (!(accelToDecel > 0)) {
          if (!this.dry) this.warn('invalid-limit', 'SET_VELOCITY_LIMIT has a value the firmware rejects; the line was ignored.', 'limit');
          return;
        }
        minCruiseRatio = 1 - Math.min(1, accelToDecel / (maxAccel !== null ? maxAccel : th.maxAccel));
      }
    }
    if (maxVelocity !== null) th.maxVelocity = maxVelocity;
    if (maxAccel !== null) th.maxAccel = maxAccel;
    if (squareCornerVelocity !== null) th.squareCornerVelocity = squareCornerVelocity;
    if (minCruiseRatio !== null) th.minCruiseRatio = minCruiseRatio;
    th.calcJunctionDeviation();
  }

  /**
   * ExtruderStepper._set_pressure_advance. The head only stops when pressure advance switches
   * between zero and non-zero (or its smooth time changes), because that changes the step
   * generation window (note_step_generation_scan_time -> flush_step_generation). On a U1 every
   * extruder already has a non-zero value from [flow_calibrator], so a slicer's
   * SET_PRESSURE_ADVANCE ADVANCE=<k> does not stop the head.
   */
  private setPressureAdvance(params: Map<string, string>): void {
    let tool = this.tool;
    const name = params.get('EXTRUDER');
    if (name !== undefined) {
      const match = /^extruder(\d*)$/i.exec(name);
      if (match) tool = match[1] ? Number(match[1]) : 0;
    }
    if (tool < 0 || tool >= this.pressureAdvance.length) return;
    const oldAdvance = this.pressureAdvance[tool] as number;
    const oldSmooth = this.smoothTime[tool] as number;
    let advance = Number(params.get('ADVANCE'));
    let smooth = Number(params.get('SMOOTH_TIME'));
    if (Number.isNaN(advance)) advance = oldAdvance;
    if (Number.isNaN(smooth)) smooth = oldSmooth;
    const oldWindow = oldAdvance ? oldSmooth : 0;
    const newWindow = advance ? smooth : 0;
    if (newWindow !== oldWindow && !this.dry) this.flushStepGeneration();
    this.pressureAdvance[tool] = advance;
    this.smoothTime[tool] = smooth;
    this.updateKinFlushDelay();
    // extruder_set_pressure_advance is sent through register_lookahead_callback.
    if (!this.dry) this.lookaheadCallback();
  }
}

/** Plan the whole file the way the firmware would and return timing and exposure numbers. */
export function simulate(source: Uint8Array, options?: SimOptions): Simulation {
  const machine = resolveMachine(options?.machine);
  const index = options?.index ?? indexGcode(source);
  return new Simulator(source, index, machine, options?.onMove).run(options?.onProgress);
}
