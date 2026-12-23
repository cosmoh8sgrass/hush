/**
 * Public contract of @u1-hush/sim.
 *
 * The simulator reads a Snapmaker U1 G-code file and predicts how the U1 firmware
 * (Snapmaker's Klipper fork) will move: per-move trapezoids from the same look-ahead
 * planner maths, tool-change motion from the firmware's own sequence, and modelled waits.
 * Everything downstream (quiet-hours scheduling, the time-cost report, the noise
 * exposure numbers) is computed from this.
 */

/** Limits and geometry of the machine, taken from Snapmaker's shipped `lava/printer.cfg`. */
export interface MachineModel {
  name: string;
  /** Firmware the numbers were read from, e.g. "2.2.0 (u1-klipper ec74215)". */
  firmware: string;
  maxVelocity: number;
  maxAccel: number;
  squareCornerVelocity: number;
  /** Klipper `minimum_cruise_ratio`; the slicer overrides it per feature with ACCEL_TO_DECEL. */
  minCruiseRatio: number;
  maxZVelocity: number;
  maxZAccel: number;
  extruder: {
    maxExtrudeOnlyVelocity: number;
    maxExtrudeOnlyAccel: number;
    instantCornerVelocity: number;
    /** Pressure advance every extruder has before the file sets one (`[flow_calibrator]` default K). Default 0.02. */
    pressureAdvance?: number;
    /** `pressure_advance_smooth_time`, seconds. Default 0.040. */
    pressureAdvanceSmoothTime?: number;
  };
  /**
   * Seconds of motion the input shaper needs on either side of a step
   * (`input_shaper_get_step_generation_window`). Only matters when no extruder uses pressure advance. Default 0.
   */
  inputShaperWindow?: number;
  /** `[gcode_arcs] resolution`: length in mm of the straight segments a G2/G3 arc is cut into. Default 0.5. */
  arcResolution?: number;
  /** Dock geometry and speeds used by the firmware's tool-change routine. */
  toolChange: {
    /** Dock X for each physical toolhead, and the shared dock Y. */
    parkX: number[];
    parkY: number;
    idleY: number;
    fastMoveSpeed: number;
    slowMoveSpeed: number;
    grabSpeed: number;
    switchAccel: number;
    /** `extruder_grab_dir` per toolhead: which side the carriage approaches the dock from. Default [true, false, false, false]. */
    grabDir?: boolean[];
    /** `horizontal_move_x`: sideways travel that latches a toolhead onto the carriage, mm. Default 10. */
    horizontalMoveX?: number;
    /** `retract_x_dist`: how far the carriage backs off after latching, mm. Default 1.5. */
    retractXDist?: number;
    /** `insertion_buffer_dist`: length of the slow final approach into the dock, mm. Default 5. */
    insertionBufferDist?: number;
    /** Default `SPEED` of the firmware's MOVE_TO_XY_IDLE_POSITION command, mm/s. Default 200. */
    idleMoveSpeed?: number;
  };
  /** Modelled waits that depend on physics the file does not contain. All are estimates. */
  waits: WaitModel;
}

export interface WaitModel {
  /** Seconds for everything before the first layer (homing, heating, cleaning, mesh). */
  startBlock: number;
  /** Hotend heating rate in degC per second, used for M109 waits after a standby cool-down. */
  hotendHeatRate: number;
  /** Fixed seconds added per tool change for sensor checks and settling that motion does not cover. */
  toolChangeOverhead: number;
  /**
   * Seconds lost each time the firmware waits for the motion queue to drain (`toolhead.wait_moves`:
   * M400, the tool-change routine) and then has to start moving again. Default 0.
   */
  drainLatency?: number;
  /** Passive cooling rate of a hotend whose target was lowered, degC per second. Default: no cooling is modelled. */
  hotendCoolRate?: number;
  /** Temperature an unheated hotend settles at, degC. Default 25. */
  ambientTemp?: number;
  /**
   * Value of the firmware's discard-position counter (`random_pos` of INNER_DISCARD_FILAMENT_BASE_DISCARD)
   * when the file starts: 1 on a freshly booted firmware. Leave out when unknown; the mean position is used.
   */
  discardCounter?: number;
}

/** What the file says about itself (header and CONFIG block). */
export interface GcodeMeta {
  slicer: string | null;
  printerModel: string | null;
  printerPreset: string | null;
  processPreset: string | null;
  /** Filament type per slot, e.g. ["PLA", "PETG"]. */
  filamentTypes: string[];
  nozzleDiameter: number | null;
  /** Layer count as stated by the slicer. */
  declaredLayers: number | null;
  /** The slicer's own time estimate in seconds, if present. */
  slicerEstimateSec: number | null;
  /** Filament of the whole print in grams, prime tower included, as stated by the slicer. */
  filamentGrams: number | null;
  /** True when the file targets a Snapmaker U1. */
  isU1: boolean;
  /** Raw `; key = value` pairs from the CONFIG block. */
  config: Record<string, string>;
}

/** A layer as a byte range of the source file. Ranges are contiguous and never overlap. */
export interface LayerSpan {
  /** 0-based, in print order. */
  index: number;
  z: number;
  height: number;
  /** Offset of the first byte of the `;LAYER_CHANGE` line that opens the layer. */
  byteStart: number;
  /** Exclusive end; equals the next layer's byteStart, or the start of the end block. */
  byteEnd: number;
  /** 1-based line number of the `;LAYER_CHANGE` line. */
  lineStart: number;
  /** Exclusive: the next layer's lineStart, or the first line of the end block. */
  lineEnd: number;
}

export interface ByteSpan {
  byteStart: number;
  byteEnd: number;
}

/** One tool change inside a layer. */
export interface ToolChangeSpan extends ByteSpan {
  layer: number;
  fromTool: number;
  toTool: number;
  /** 1-based line number of the `T<n>` line. */
  line: number;
  /** The `T<n>` line itself, line terminator included. */
  toolLine: ByteSpan;
  /** The `SM_PRINT_PREEXTRUDE_FILAMENT` line that follows the `T<n>` line, if the slicer wrote one. */
  preExtrudeLine: ByteSpan | null;
  /** True when the span is delimited by the prime tower's `; CP TOOLCHANGE START/END` markers. */
  primeTower: boolean;
}

/** Structural index of a file. Cheap to build; no motion planning. */
export interface GcodeIndex {
  meta: GcodeMeta;
  layers: LayerSpan[];
  /** Everything executed before the first layer. */
  startBlock: ByteSpan;
  /** Everything executed after the last layer (end G-code). */
  endBlock: ByteSpan;
  /** One span per tool change, covering the slicer's whole tool-change block. */
  toolChanges: ToolChangeSpan[];
  /** Tool selected by the last `T<n>` of the start block; 0 when the start block selects none. */
  initialTool: number;
  /** Line terminator of the file, so a rewriter can add lines that match. */
  lineEnding: 'lf' | 'crlf';
  lineCount: number;
  byteLength: number;
}

/** Feature classes the slicer labels with `;TYPE:`. */
export type FeatureKind =
  | 'outer-wall'
  | 'inner-wall'
  | 'infill'
  | 'solid-infill'
  | 'gap-infill'
  | 'top-surface'
  | 'bottom-surface'
  | 'bridge'
  | 'support'
  | 'skirt-brim'
  | 'prime-tower'
  | 'travel'
  | 'other';

/** Upper edges of the histogram bins, shared by every stat block. */
export interface ExposureBins {
  /** mm/s, e.g. [25, 50, ..., 500]. */
  velocity: number[];
  /** mm/s^2, e.g. [500, 1000, 2000, 3000, 5000, 7500, 10000, 15000, 20000]. */
  accel: number[];
}

/**
 * Where the time went, and how hard the machine was driven while it did.
 * These are computed facts about the planned motion, not a noise model.
 */
export interface MotionStats {
  /** Total seconds, including waits. */
  time: number;
  /** Seconds of XY/Z motion (print + travel), excluding tool changes and waits. */
  motionTime: number;
  printTime: number;
  travelTime: number;
  /** Seconds inside firmware tool-change routines (dock moves, pre-extrude, cut-off). */
  toolChangeTime: number;
  /** Modelled waits: heating, dwells. */
  waitTime: number;
  toolChanges: number;
  distance: number;
  travelDistance: number;
  /** Highest toolhead speed actually reached, mm/s. */
  peakVelocity: number;
  /** Highest XY acceleration actually used, mm/s^2. */
  peakAccel: number;
  /** Seconds spent at each cruise/instantaneous speed bin (XY motion). */
  secondsAtVelocity: number[];
  /** Seconds spent accelerating or decelerating at each acceleration bin (XY motion). */
  secondsAtAccel: number[];
  /** Number of acceleration and deceleration phases (each one is a force reversal on the gantry). */
  accelPhases: number;
  /** Of these, the hard ones: more than 100 mm/s gained or lost at more than 5,000 mm/s^2 (`HARD_CHANGE`, `HARD_ACCEL`). */
  hardStarts: number;
  /** Z direction reversals (the source of the U1's Z "thump"), and the Z acceleration they ran at. */
  zReversals: number;
  zPeakAccel: number;
  zPeakVelocity: number;
  /** Time-weighted mean duty (0..1) of the part fan and the auxiliary (cavity) fan. */
  partFanDuty: number;
  auxFanDuty: number;
  /** Seconds per feature class. */
  secondsByFeature: Partial<Record<FeatureKind, number>>;
  /** `hardStarts`, by what was being printed. */
  hardStartsByFeature: Partial<Record<FeatureKind | 'tool-change', number>>;
}

export interface LayerResult extends LayerSpan {
  /** Seconds from print start (start of the start block) to the start of this layer. */
  startTime: number;
  stats: MotionStats;
}

/** Timing of one tool change, as the simulator replayed it. */
export interface ToolChangeResult {
  layer: number;
  /** 1-based line number of the `T<n>` line. */
  line: number;
  fromTool: number;
  toTool: number;
  /** Seconds from print start to the moment the `T<n>` command begins (the head has stopped). */
  startTime: number;
  /** Seconds for the whole change: dock moves plus pre-extrude when the firmware runs it. */
  duration: number;
  /** Seconds of the firmware's dock moves alone (the `T<n>` command). */
  dockTime: number;
  /** Seconds inside `SM_PRINT_PREEXTRUDE_FILAMENT`; 0 when the firmware skips it. */
  preExtrudeTime: number;
  /** Part of `preExtrudeTime` that is a modelled heating wait. */
  heatWaitTime: number;
}

export interface SimWarning {
  code: string;
  message: string;
  line?: number;
}

export interface Simulation {
  index: GcodeIndex;
  machine: MachineModel;
  bins: ExposureBins;
  /** Whole print, start block and end block included. */
  total: MotionStats;
  /** Start block only (mostly modelled waits). */
  start: MotionStats;
  layers: LayerResult[];
  /** End block only (end G-code and the firmware's PRINT_END). */
  end: MotionStats;
  /** Every tool change inside a layer, in print order. */
  toolChanges: ToolChangeResult[];
  /** Layers in which the file pauses the print for its owner, a change of filament for one. One entry for each pause. */
  pauses: number[];
  warnings: SimWarning[];
}

/**
 * What issued a move: a move line of the file, or one of the firmware's own routines, whose
 * speeds and accelerations the file does not spell out.
 *  - 'tool-change': the dock moves of `T<n>`
 *  - 'pre-extrude': `SM_PRINT_PREEXTRUDE_FILAMENT` on the first use of a toolhead (purge, cut-off, nozzle wipe)
 *  - 'print-end': `PRINT_END` (retract, lift, park the toolhead, move to the front corner)
 */
export type MoveOrigin = 'file' | 'tool-change' | 'pre-extrude' | 'print-end';

/** One planned move: the trapezoid the firmware would hand to its step generator. */
export interface PlannedMove {
  /** 1-based line of the file that issued the move. */
  line: number;
  /** Layer the line belongs to; -1 for the end block. */
  layer: number;
  /** Feature of the move; 'tool-change' for moves the firmware's own routines add. */
  feature: FeatureKind | 'tool-change';
  origin: MoveOrigin;
  /** Seconds from print start to the start of the move. */
  startTime: number;
  /** Length in mm: the XYZ distance, or the filament length of an extrude-only move. */
  distance: number;
  /** Where the head is when the move starts: X, Y, Z in mm. */
  from: [number, number, number];
  /** Displacement on X, Y, Z and E, in mm. */
  delta: [number, number, number, number];
  /** Speeds along the move at its start, cruise and end, mm/s. */
  startV: number;
  cruiseV: number;
  endV: number;
  /** Acceleration used on both ramps, mm/s^2. */
  accel: number;
  /** Seconds accelerating, cruising and decelerating. */
  accelT: number;
  cruiseT: number;
  decelT: number;
  /** Duty (0..1) of the part fan and the auxiliary fan while the move runs. */
  partFan: number;
  auxFan: number;
}

export interface SimOptions {
  machine?: MachineModel;
  /** An index already built for exactly these bytes, to save a pass over the file. */
  index?: GcodeIndex;
  /** Called with 0..1 as the file is processed. */
  onProgress?: (fraction: number) => void;
  /**
   * Called for every planned move of the layers and the end block, in the order the head makes
   * them. The same object is filled in again for the next move, so copy what you want to keep.
   */
  onMove?: (move: PlannedMove) => void;
}
