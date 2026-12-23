import type { HardStarts, HushErrorCode, HushOptions, HushReport, LevelTimes, LineEdit, PrintTimes, QuietLevelId, SliceAdvice, SlicedTimes, OwnPresets } from '@u1-hush/core';
import type { ExposureBins, SimWarning } from '@u1-hush/sim';
import type { TracePair } from '../player/clip';
import type { PrintShape } from './shape';

export type { HushErrorCode, LineEdit, QuietLevelId, SlicedTimes };

/** A built-in level, or an owner's own limits. */
export type Level = HushOptions['level'];

/**
 * Options as they cross to the worker. `onProgress` is a function and cannot be posted;
 * progress comes back as messages instead.
 */
export type EngineOptions = Omit<HushOptions, 'onProgress'>;

export interface PlateInfo {
  name: string;
  bytes: number;
}

export interface FileInfo {
  kind: 'gcode' | 'gcode3mf';
  /** A file Hush made goes by the name it had before. */
  fileName: string;
  plates: PlateInfo[];
  /** The file as the slicer wrote it, when the one that was opened is a quiet file. Everything else is about this one. */
  sliced: Blob | null;
}

/** What the result page needs from one processed plate. The full simulations stay in the worker. */
export interface PlateOutcome {
  /** The run it came from. */
  run: number;
  name: string;
  /** The quiet plate as plain G-code, which is the form the printer lists and prints. */
  gcode: Blob;
  report: HushReport;
  /** Bin edges for the histograms in the report's stats. */
  bins: ExposureBins;
  /** Firmware the motion planner was matched to, as the simulator states it. */
  firmware: string;
  /** The slicer's own estimate for the untouched file, when the file states one. */
  slicerEstimateSec: number | null;
  /** Settings to change the next time the model is sliced. */
  advice: SliceAdvice[];
  /** The slicer preset of this file with that advice taken, and with the level's limits on top. Null where there is nothing to change. */
  presets: OwnPresets;
  simWarnings: SimWarning[];
  /** The plan as text for a meter link (`#/meter?plan=…`), in the noise meter's own format. */
  meterPlan: string;
}

export interface HushRun {
  /** Counts the jobs of one desk. */
  id: number;
  output: Blob;
  fileName: string;
  kind: FileInfo['kind'];
  plates: PlateOutcome[];
}

/** What decides how long a layer takes at a level. */
export interface TimingOptions {
  protectSurface: boolean;
  limitAuxFan: boolean;
  limitCoverFan: boolean;
}

/** The timing options among `options`, with the engine's own answer where one is left out. */
export function timingOptions(options: Partial<TimingOptions>): TimingOptions {
  return {
    protectSurface: options.protectSurface === true,
    limitAuxFan: options.limitAuxFan !== false,
    limitCoverFan: options.limitCoverFan !== false,
  };
}

/** The same text for the same timing options. */
export function timingKey(options: Partial<TimingOptions>): string {
  const { protectSurface, limitAuxFan, limitCoverFan } = timingOptions(options);
  return JSON.stringify([protectSurface, limitAuxFan, limitCoverFan]);
}

/** The same text for the same limits. */
export function limitsKey(level: Level): string {
  return typeof level === 'string' ? level : JSON.stringify(level);
}

/** Every level a plan with these options uses. Quiet hours may name levels of their own. */
export function levelsOf({ level, quietHours = [], abTest, abLevels = [] }: Pick<EngineOptions, 'level' | 'quietHours' | 'abTest' | 'abLevels'>): Level[] {
  if (abTest && abLevels.length > 0) return [...abLevels];
  return abTest || quietHours.length === 0 ? [level] : [...new Set(quietHours.map((window) => window.level ?? level))];
}

export interface MeasureRequest extends TimingOptions {
  /** Plate names, the one on the screen first. */
  plates: string[];
  /** Worked out first; the other built-in levels follow. */
  levels: Level[];
  /** Go on with a file that was sliced for another printer. */
  force: boolean;
}

export interface RunRequest {
  plates: string[];
  options: EngineOptions;
  /** Tell the layer times at every level of the plan too, also for a print that needs none of them. */
  times?: boolean;
}

/** Predicted layer times as they become known, one message for each simulation. */
export type Measured =
  | { plate: string; sliced: Omit<PrintTimes, 'quiet'> }
  | ({ plate: string; level: Level; quiet: LevelTimes & HardStarts } & TimingOptions);

/** What the owner waits for: the print planned as it was sliced, or as it will be quiet. */
export type Stage = 'sliced' | 'quiet';

export interface DeskListener {
  onOpen?: (info: FileInfo) => void;
  onMeasured?: (measured: Measured) => void;
  /** What a plate looks like, once there is nothing more pressing to do. */
  onShape?: (plate: string, shape: PrintShape) => void;
  /** Work the owner is waiting for. Says nothing about what is worked out ahead of time. */
  onProgress?: (fraction: number, stage: Stage) => void;
  /** The file cannot be opened or measured. */
  onFail?: (error: Error) => void;
}

/** One layer, planned as sliced and as Hush rewrote it. */
export interface LayerTrace {
  pair: TracePair;
  /** The lines Hush changed in it. */
  edits: LineEdit[];
  /** How many lines it has. */
  lines: number;
}

/** One opened file and a worker that remembers everything it has worked out about it. */
export interface Desk {
  /** What to work out ahead of time. A new request replaces the last one. */
  measure(request: MeasureRequest): void;
  /** Make the quiet file. A newer request replaces one that is still waiting, which then rejects with `CancelledError`. */
  make(request: RunRequest): Promise<HushRun>;
  /** One layer (0-based) of a plate. */
  trace(outcome: PlateOutcome, layer: number): Promise<LayerTrace>;
  close(): void;
}

/** Why the engine refused a file, or did not answer. */
export type EngineCode = HushErrorCode | 'not-started' | 'unreadable';

/**
 * An error the engine raised. `code` is set when the engine refused the file on purpose,
 * so the page can offer the matching way forward and say it in its own language.
 */
export class EngineError extends Error {
  readonly code: EngineCode | null;
  constructor(message: string, code: EngineCode | null) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
  }
}

/** Thrown when a job is dropped because its answer is no longer wanted. The UI treats it as "nothing happened". */
export class CancelledError extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'CancelledError';
  }
}

export function isCancelled(error: unknown): boolean {
  return error instanceof CancelledError || (error instanceof DOMException && error.name === 'AbortError');
}
