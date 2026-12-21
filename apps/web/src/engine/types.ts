import type { HushErrorCode, HushOptions, HushReport, LevelId, QuietPolicy } from '@u1-hush/core';
import type { ExposureBins, SimWarning } from '@u1-hush/sim';
import type { TracePair } from '../player/clip';

export type QuietLevelId = Exclude<LevelId, 'normal'>;
export type { HushErrorCode };
export type LevelTable = Record<LevelId, QuietPolicy>;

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
  fileName: string;
  plates: PlateInfo[];
}

/** What the result page needs from one processed plate. The full simulations stay in the worker. */
export interface PlateOutcome {
  name: string;
  report: HushReport;
  /** Bin edges for the histograms in the report's stats. */
  bins: ExposureBins;
  /** Firmware the motion planner was matched to, as the simulator states it. */
  firmware: string;
  /** The slicer's own estimate for the untouched file, when the file states one. */
  slicerEstimateSec: number | null;
  simWarnings: SimWarning[];
  /** The plan as text for a meter link (`#/meter?plan=…`), in the noise meter's own format. */
  meterPlan: string;
}

export interface HushRun {
  output: Blob;
  fileName: string;
  kind: FileInfo['kind'];
  plates: PlateOutcome[];
  /** True when the numbers are invented sample data, never when they come from a file. */
  sample: boolean;
}

export interface RunRequest {
  /** Plate names to process, or every plate in the file. */
  plates: string[] | 'all';
  options: EngineOptions;
}

export interface RunHooks {
  onProgress?: (fraction: number, stage: string) => void;
  signal?: AbortSignal;
}

export interface Engine {
  /** True for the mock engine. The UI shows a "sample data" banner whenever this is set. */
  readonly sample: boolean;
  loadLevels(): Promise<LevelTable>;
  inspect(file: File, signal?: AbortSignal): Promise<FileInfo>;
  run(file: File, request: RunRequest, hooks?: RunHooks): Promise<HushRun>;
  /** One layer (0-based) of one plate, planned as sliced and as Hush rewrote it. */
  trace(sliced: Blob, slicedName: string, run: HushRun, plate: string, layer: number, signal?: AbortSignal): Promise<TracePair>;
  /** The G-code of one plate of a print file, as a plain `.gcode` body. */
  plateGcode(file: Blob, fileName: string, plate: string, signal?: AbortSignal): Promise<Blob>;
}

/**
 * An error the engine raised. `code` is set when the engine refused the file on purpose,
 * so the page can offer the matching way forward.
 */
export class EngineError extends Error {
  readonly code: HushErrorCode | null;
  constructor(message: string, code: HushErrorCode | null) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
  }
}

/** Thrown when the caller cancels a job. The UI treats it as "nothing happened". */
export class CancelledError extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'CancelledError';
  }
}

export function isCancelled(error: unknown): boolean {
  return error instanceof CancelledError || (error instanceof DOMException && error.name === 'AbortError');
}
