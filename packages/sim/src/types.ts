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
  };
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
  lineStart: number;
  lineEnd: number;
}

export interface ByteSpan {
  byteStart: number;
  byteEnd: number;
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
  toolChanges: Array<ByteSpan & { layer: number; fromTool: number; toTool: number }>;
  lineCount: number;
  byteLength: number;
}

/** Feature classes the slicer labels with `;TYPE:`. */
export type FeatureKind =
  | 'outer-wall'
  | 'inner-wall'
  | 'infill'
  | 'solid-infill'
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
  /** Z direction reversals (the source of the U1's Z "thump"), and the Z acceleration they ran at. */
  zReversals: number;
  zPeakAccel: number;
  zPeakVelocity: number;
  /** Time-weighted mean duty (0..1) of the part fan and the auxiliary (cavity) fan. */
  partFanDuty: number;
  auxFanDuty: number;
  /** Seconds per feature class. */
  secondsByFeature: Partial<Record<FeatureKind, number>>;
}

export interface LayerResult extends LayerSpan {
  /** Seconds from print start (start of the start block) to the start of this layer. */
  startTime: number;
  stats: MotionStats;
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
  warnings: SimWarning[];
}

export interface SimOptions {
  machine?: MachineModel;
  /** Called with 0..1 as the file is processed. */
  onProgress?: (fraction: number) => void;
}
