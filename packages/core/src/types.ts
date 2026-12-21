/**
 * Public contract of @u1-hush/core: the engine the web app, the CLI and the
 * post-processing script all call.
 */
import type { GcodeIndex, MotionStats, SimOptions, Simulation } from '@u1-hush/sim';

export type LevelId = 'normal' | 'evening' | 'night' | 'silent';

/** A set of caps. `null` means "leave as sliced". */
export interface QuietPolicy {
  id: string;
  label: string;
  /** mm/s cap on non-extruding XY moves. */
  travelSpeed: number | null;
  /** mm/s cap on extruding moves. */
  printSpeed: number | null;
  /** mm/s^2 cap on XY acceleration. */
  accel: number | null;
  squareCornerVelocity: number | null;
  /** mm/s^2. Snapmaker's wiki recommends 200 against the Z thump. */
  zAccel: number | null;
  zVelocity: number | null;
  /** mm/s cap applied around `T<n>` so the firmware's dock moves slow down too. */
  dockSpeed: number | null;
  /** 0..1 ceiling for the auxiliary (cavity) fan, `M106 P2`. */
  auxFanMax: number | null;
  /** 0..1 ceiling for the part fan. Off by default because it changes print quality. */
  partFanMax: number | null;
}

/** Local wall-clock window, "HH:MM" 24-hour. May wrap midnight ("22:00" to "07:00"). */
export interface QuietWindow {
  start: string;
  end: string;
}

export interface HushOptions {
  /** Policy used in quiet stretches. */
  level: Exclude<LevelId, 'normal'> | QuietPolicy;
  /**
   * When to be quiet. Omitted or empty: the whole print is quiet.
   * With windows, layers outside them print exactly as sliced.
   */
  quietHours?: QuietWindow[];
  /** Planned start of the print, epoch milliseconds. Needed for quiet hours and finish-by. Default: now. */
  startAt?: number;
  /** Offset of the user's wall clock from UTC in minutes (e.g. +330 for IST). Default: the runtime's. */
  utcOffsetMinutes?: number;
  /** Latest acceptable finish time, epoch milliseconds. */
  finishBy?: number;
  /** Minutes of safety applied on both sides of each quiet window. Default 10. */
  marginMinutes?: number;
  /** Leave outer walls exactly as sliced. Default true. */
  protectSurface?: boolean;
  /** Process a file whose printer_model is not a Snapmaker U1. Default false. */
  force?: boolean;
  /**
   * A/B test: ignore quiet hours and finish-by, and alternate normal and quiet blocks so the
   * difference can be measured with a phone during one ordinary print. The first two layers
   * print as sliced, then blocks alternate starting with a normal one. Blocks switch at layer
   * boundaries and each lasts at least `blockSeconds` of predicted time (default 90).
   */
  abTest?: { blockSeconds?: number };
  onProgress?: (fraction: number, stage: string) => void;
}

/** The simulator functions `hush` calls. Injected so the engine can be tested without the real one. */
export interface HushDeps {
  indexGcode: (source: Uint8Array) => GcodeIndex;
  simulate: (source: Uint8Array, options?: SimOptions) => Simulation;
  mergeStats: (parts: MotionStats[]) => MotionStats;
}

export interface LayerPlan {
  index: number;
  z: number;
  /** Policy id applied to this layer; 'normal' means untouched. */
  level: string;
  /** Predicted seconds from print start. */
  startTime: number;
  endTime: number;
}

export interface SwitchPoint {
  layer: number;
  z: number;
  /** Predicted seconds from print start. */
  atSeconds: number;
  /** Predicted wall-clock time, epoch milliseconds. */
  atClock: number;
  from: string;
  to: string;
}

export interface EditCounts {
  /** `F` values written lower than the sliced value (rewritten or added to a move that inherited it). */
  feedRatesCapped: number;
  /** Acceleration settings lowered: the slicer's own lines rewritten, plus lines Hush added to apply the cap. */
  accelLinesCapped: number;
  /** `T<n>` lines wrapped in a dock-speed cap. */
  toolChangesWrapped: number;
  /** Fan settings lowered: `M106` lines rewritten to a ceiling, plus lines Hush added to apply it when a quiet stretch starts. */
  fanLinesCapped: number;
  /** Command lines added (each ends with `; hush+`). The `; hush:` header block is not counted. */
  linesInserted: number;
  /** Lines of the source rewritten in place (each ends with a `; hush …` record of the original values). */
  linesChanged: number;
}

/** What each layer gets: a policy, or `null` to leave the layer exactly as sliced. */
export type LayerLevel = QuietPolicy | null;

export interface RewriteOptions {
  /** Leave outer-wall extrusion (speed and acceleration) exactly as sliced. Default true. */
  protectSurface?: boolean;
  /**
   * Extra lines for the `; hush:` header block, for example how the plan was made
   * (quiet hours, start time). Each is written as `; hush: <text>`.
   */
  headerNotes?: string[];
}

export interface RewriteResult {
  output: Uint8Array;
  edits: EditCounts;
}

/** What `readHushHeader` finds in a file Hush has already processed. */
export interface HushHeader {
  version: string;
  /** Every `; hush:` line, without the prefix. */
  lines: string[];
}

export interface InvariantViolation {
  /** Stable identifier of the broken rule, e.g. "coordinate-changed". */
  code: string;
  message: string;
  /** 1-based line number in the original file, when the violation belongs to a line. */
  line?: number;
}

export interface InvariantReport {
  ok: boolean;
  /** At most the first 100 violations. */
  violations: InvariantViolation[];
  /** Lines compared, for reporting. */
  checked: { lines: number; motionLines: number; changedLines: number; insertedLines: number };
}

export interface InvariantOptions {
  /** With the original file's index, changes are also required to stay inside the layer spans. */
  index?: Pick<GcodeIndex, 'layers'>;
  /**
   * The plan, one entry per layer of `index`: true for a quiet layer. With it, every other
   * layer is required to be untouched and to run exactly as sliced.
   */
  quietLayers?: ReadonlyArray<boolean>;
}

export interface PrintSummary {
  /** Predicted total seconds. */
  time: number;
  /** Predicted finish, epoch milliseconds. */
  finishAt: number;
  stats: MotionStats;
}

export interface FinishByOutcome {
  requested: number;
  met: boolean;
  /** Level actually used in quiet stretches after the search. */
  levelUsed: string;
  /** Plain-language explanation of the choice. */
  note: string;
}

export interface HushWarning {
  code: string;
  message: string;
}

/** One block of an A/B test, in print order. */
export interface AbBlock {
  index: number;
  quiet: boolean;
  /** Policy id of the block; 'normal' for the untouched ones. */
  level: string;
  /** 0-based layer indices, inclusive. */
  firstLayer: number;
  lastLayer: number;
  /** Predicted seconds from print start. */
  start: number;
  end: number;
}

export interface HushReport {
  policy: QuietPolicy;
  before: PrintSummary;
  after: PrintSummary;
  timeAddedSeconds: number;
  timeAddedPercent: number;
  /** Predicted seconds printed in a quiet level. */
  quietSeconds: number;
  /** Stats of the quiet stretches only, before and after, for a like-for-like comparison. */
  quietStretch: { before: MotionStats; after: MotionStats } | null;
  layers: LayerPlan[];
  switches: SwitchPoint[];
  edits: EditCounts;
  finishBy: FinishByOutcome | null;
  warnings: HushWarning[];
  /** The planned start the predictions are counted from, epoch milliseconds. */
  startAt: number;
  /** Wall-clock offset from UTC used for quiet hours and for the times in notes, minutes. */
  utcOffsetMinutes: number;
  /** Blocks of the A/B test, or null when A/B test mode is off. */
  abBlocks: AbBlock[] | null;
}

/** The plan as the noise meter needs it: when the print is quiet, in seconds from print start. */
export interface PlanSegment {
  quiet: boolean;
  /** Policy id; 'normal' for untouched stretches (start block, end block, normal layers). */
  level: string;
  start: number;
  end: number;
}

export interface PlanTimeline {
  totalSeconds: number;
  segments: PlanSegment[];
}

export interface HushResult {
  /** The rewritten G-code. */
  output: Uint8Array;
  report: HushReport;
  before: Simulation;
  after: Simulation;
}

/** One printable plate inside a container file. */
export interface Plate {
  /** e.g. "plate_1.gcode" for a 3MF member, or the file name for a bare .gcode. */
  name: string;
  gcode: Uint8Array;
}

export interface PrintFile {
  kind: 'gcode' | 'gcode3mf';
  fileName: string;
  plates: Plate[];
}

export interface SaveOptions {
  /**
   * New predicted print time per replaced plate, in seconds, keyed by plate name
   * (pass `result.report.after.time`). For a `.gcode.3mf` this is written to that
   * plate's `prediction` in `Metadata/slice_info.config`.
   */
  predictedSeconds?: Map<string, number>;
}
