/**
 * Public contract of @u1-hush/core: the engine the web app, the CLI and the
 * post-processing script all call.
 */
import type { MotionStats, Simulation } from '@u1-hush/sim';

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
  onProgress?: (fraction: number, stage: string) => void;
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
  feedRatesCapped: number;
  accelLinesCapped: number;
  toolChangesWrapped: number;
  fanLinesCapped: number;
  linesInserted: number;
  linesChanged: number;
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
