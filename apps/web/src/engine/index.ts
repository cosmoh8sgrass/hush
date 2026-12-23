/**
 * The only door to the engine. Everything that reads a print file runs in a Web Worker behind it.
 * The page itself uses only the parts of `@u1-hush/core` that work on numbers it already has:
 * the level table and `previewPlan`.
 */
export type {
  Desk,
  DeskListener,
  EngineCode,
  EngineOptions,
  FileInfo,
  HushErrorCode,
  HushRun,
  LayerTrace,
  Level,
  LineEdit,
  Measured,
  MeasureRequest,
  PlateInfo,
  PlateOutcome,
  QuietLevelId,
  RunRequest,
  Stage,
  TimingOptions,
} from './types';
export type { PrintShape } from './shape';
export { CancelledError, EngineError, isCancelled, levelsOf, limitsKey, timingKey } from './types';
export { isQuietFile, openDesk, proveRun, runHush, waitingRun, warmUp } from './client';
