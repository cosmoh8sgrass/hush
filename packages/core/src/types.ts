/**
 * Public contract of @u1-hush/core: the engine the web app, the CLI and the
 * post-processing script all call.
 */
import type { GcodeIndex, MotionStats, SimOptions, Simulation } from '@u1-hush/sim';
import type { PrintPause } from './pauses.js';

export type LevelId = 'normal' | 'evening' | 'night' | 'silent';
export type QuietLevelId = Exclude<LevelId, 'normal'>;

/**
 * Why Hush refused a file (`HushError.code`):
 *  - 'not-u1': sliced for another printer, and `force` is off
 *  - 'not-sliced': a 3MF project with no sliced G-code in it, or a file that is not a slicer's output
 *  - 'edited-after-hush': a file Hush wrote was edited since, so it cannot be restored exactly
 *  - 'already-hushed': `rewrite` was given a file that still carries Hush marks
 *  - 'damaged': a 3MF file that is cut short or whose content does not match its checksums
 */
export type HushErrorCode = 'not-u1' | 'not-sliced' | 'breaks-off' | 'edited-after-hush' | 'already-hushed' | 'damaged';

/** A set of caps. `null` means "leave as sliced". */
export interface QuietPolicy {
  id: string;
  label: string;
  /** One plain sentence on what the level does, for people choosing one. Set on every built-in level. */
  description?: string;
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
  /**
   * 0..1 ceiling for the exhaust fan of the top cover while it cools the chamber
   * (`SET_PURIFIER_MODE MODE=1 FAN_SPEED=`). The firmware takes the value as the lowest speed
   * and turns the fan up by itself as the chamber nears the filament's temperature limit.
   */
  coverFanMax: number | null;
  /**
   * Speeds the printer itself is loud at. A print or travel move that would run inside one of
   * these stretches runs at its lower end instead. From slow to fast, none touching another.
   */
  avoidSpeeds?: readonly SpeedBand[];
}

/** From `from` to `to`, mm/s; both ends are speeds a move may run at. */
export interface SpeedBand {
  from: number;
  to: number;
}

/** The numbers of a level an owner may set, in the policy's units. `null` leaves that one as sliced. */
export type LimitChanges = Partial<Pick<QuietPolicy, 'travelSpeed' | 'printSpeed' | 'accel' | 'auxFanMax' | 'partFanMax' | 'coverFanMax' | 'avoidSpeeds'>>;

/** Local wall-clock window, "HH:MM" 24-hour. May wrap midnight ("22:00" to "07:00"). */
export interface QuietWindow {
  start: string;
  end: string;
  /** Level for these hours only. Default: `HushOptions.level`. Where windows overlap the quieter level holds. */
  level?: QuietLevelId;
  /** The days these hours start on, 0 for Monday. Default: every day. */
  days?: readonly number[];
}

export interface HushOptions {
  /** Policy used in quiet stretches. A window may name another built-in level for its own hours. */
  level: QuietLevelId | QuietPolicy;
  /**
   * When to be quiet. Omitted or empty: the whole print is quiet.
   * With windows, layers outside them print exactly as sliced.
   */
  quietHours?: QuietWindow[];
  /** Planned start of the print, epoch milliseconds. Needed for quiet hours and finish-by. Default: now. */
  startAt?: number;
  /** Offset of the user's wall clock from UTC in minutes (e.g. +330 for IST). Default: the runtime's. */
  utcOffsetMinutes?: number;
  /**
   * Latest acceptable finish time, epoch milliseconds. A print that would be later gets looser
   * limits, by no more than it needs to finish `marginMinutes` before that time.
   */
  finishBy?: number;
  /**
   * Seconds the print may take longer than as sliced. A print that would gain more gets looser
   * limits, by no more than it needs. Not together with `finishBy`.
   */
  addAtMost?: number;
  /** Minutes of safety applied on both sides of each quiet window, and in front of a finish time that limits are loosened for. Default 10. */
  marginMinutes?: number;
  /**
   * Leave outer-wall extrusion at its sliced speed and acceleration. Default: true when the
   * plan leaves some layers as sliced (quiet hours), false when every layer is quiet and for
   * an A/B test. A speed change part-way up is what can show on the surface; with no change
   * part-way there is nothing to protect.
   */
  protectSurface?: boolean;
  /**
   * Apply the level's ceiling on the auxiliary fan (`M106 P2`). Default true. With false the
   * auxiliary fan runs as sliced at every level; a custom policy's `auxFanMax` is ignored too.
   */
  limitAuxFan?: boolean;
  /**
   * Apply the level's ceiling on the exhaust fan of the top cover (`SET_PURIFIER_MODE`).
   * Default true. With false the cover's fan runs as sliced at every level; a custom policy's
   * `coverFanMax` is ignored too.
   */
  limitCoverFan?: boolean;
  /**
   * Switch the chamber light off when a quiet stretch starts, and on again after it if the file had
   * switched it on. Default false: the printer's camera needs the light for a timelapse and to
   * notice a failed print.
   */
  lightOff?: boolean;
  /** Process a file whose printer_model is not a Snapmaker U1. Default false. */
  force?: boolean;
  /**
   * A/B test: ignore quiet hours and finish-by, and alternate normal and quiet blocks so the
   * difference can be measured with a phone during one ordinary print. The first two layers
   * print as sliced, then blocks alternate starting with a normal one. Blocks switch at layer
   * boundaries and their lengths follow a fixed uneven sequence of 90 to 240 seconds (longer in
   * proportion where two layers take more than 90 seconds), so the meter can tell the blocks
   * apart by their pattern.
   */
  abTest?: boolean;
  /**
   * With `abTest`: the levels to try in turn, in place of `level`, so one print says how much each
   * of them helps. Every one needs four quiet blocks, so the print has to be longer.
   */
  abLevels?: ReadonlyArray<HushOptions['level']>;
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
  /** Hard starts and stops of the toolhead in this layer (`MotionStats.hardStarts`). */
  hardStarts: number;
  /** The same layer in the file as it was sliced. */
  sliced: { seconds: number; hardStarts: number };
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
  /** Settings of the top cover's exhaust fan lowered, counted the same way. */
  coverFanLinesCapped: number;
  /** Command lines added (each ends with `; hush+`). The `; hush:` header block is not counted. */
  linesInserted: number;
  /** Lines that switch the chamber light off or back on. Counted in `linesInserted` too. */
  lightLinesAdded: number;
  /** Lines of the source rewritten in place (each ends with a `; hush …` record of the original values). */
  linesChanged: number;
}

/** What each layer gets: a policy, or `null` to leave the layer exactly as sliced. */
export type LayerLevel = QuietPolicy | null;

export interface RewriteOptions {
  /** Leave outer-wall extrusion (speed and acceleration) exactly as sliced. Default true. */
  protectSurface?: boolean;
  /** Switch the chamber light off for the quiet stretches. Default false. */
  lightOff?: boolean;
  /**
   * Extra lines for the `; hush:` header block, for example how the plan was made
   * (quiet hours, start time). Each is written as `; hush: <text>`.
   */
  headerNotes?: string[];
}

export interface RewriteResult {
  output: Uint8Array;
  edits: EditCounts;
  /** True when `PRINT_END` runs under the last layer's policy, with the sliced limits put back after it. */
  endQuiet: boolean;
  /** True when Hush switched off a light the sliced file had switched on. */
  darkened: boolean;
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
  /** The limits were raised above those of the level, to finish in time. The report's policies hold the numbers used. */
  loosened: boolean;
  /** Plain-language explanation of the choice. */
  note: string;
}

/** What came of `HushOptions.addAtMost`. */
export interface BudgetOutcome {
  /** Seconds. */
  requested: number;
  /** The limits were raised above those of the level, to stay within it. */
  loosened: boolean;
  /** Plain-language explanation of the choice. */
  note: string;
}

export interface HushWarning {
  code: string;
  message: string;
}

/** Why a move in a quiet stretch stayed above a cap. */
export type AboveCapReason = 'protected-surface' | 'tool-change' | 'print-end-park' | 'first-use-wipe' | 'wipe' | 'other';

/** Moves in the quiet stretches that stayed above a cap of the policy, for one reason. */
export interface AboveCapGroup {
  reason: AboveCapReason;
  /** One plain sentence a printer owner understands. */
  note: string;
  moves: number;
  seconds: number;
  /** mm/s */
  peakVelocity: number;
  /** mm/s^2 */
  peakAccel: number;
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
  /** The limits of the quietest level used, with any fan ceiling left out or eased and any loosening for the finish time. */
  policy: QuietPolicy;
  /** The limits of every level used, the quietest first. One, unless quiet hours name levels of their own. */
  policies: QuietPolicy[];
  before: PrintSummary;
  after: PrintSummary;
  timeAddedSeconds: number;
  timeAddedPercent: number;
  /** Predicted seconds printed in a quiet level. */
  quietSeconds: number;
  /** Stats of the quiet stretches only (the end block included when it is quiet), before and after, for a like-for-like comparison. */
  quietStretch: { before: MotionStats; after: MotionStats } | null;
  /**
   * The speeds the owner's limits keep out of, and the seconds of the quiet stretches spent inside
   * them, as sliced and with Hush. What is left is speeding up and slowing down through them, and
   * moves whose speed Hush does not set. null without any, or when they are too narrow to count.
   */
  avoided: { bands: SpeedBand[]; before: number; after: number } | null;
  /** Peaks over the quiet stretches (end block included when quiet), counting only moves Hush controls. null when nothing is quiet. */
  quietControlled: { before: MotionStats; after: MotionStats } | null;
  /** Moves in quiet stretches that stayed above a cap, grouped by why. */
  aboveCaps: AboveCapGroup[];
  /** True when the end of the print (the slicer's end code and `PRINT_END`) runs under the quiet policy. */
  endQuiet: boolean;
  /** Outer walls kept at their sliced speed and acceleration: the value actually used. */
  protectSurface: boolean;
  /** The level's auxiliary fan ceiling applied: the value actually used. */
  limitAuxFan: boolean;
  /** The level's ceiling on the top cover's exhaust fan applied: the value actually used. */
  limitCoverFan: boolean;
  /** The chamber light goes off in the quiet stretches. */
  lightOff: boolean;
  layers: LayerPlan[];
  switches: SwitchPoint[];
  /** Where the print waits for its owner. */
  pauses: PrintPause[];
  /** How often the print changes tools, and how often in the quiet layers. */
  toolChanges: { all: number; quiet: number };
  edits: EditCounts;
  finishBy: FinishByOutcome | null;
  budget: BudgetOutcome | null;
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
  /** Policy id; 'normal' for untouched layers. */
  level: string;
  start: number;
  end: number;
  /** Number of the segment's first layer as the printer shows it, counted from 1. */
  layer: number;
}

export interface PlanTimeline {
  totalSeconds: number;
  /** When the first layer is predicted to begin. Missing for a print without layers. */
  firstLayerSeconds?: number;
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
