/**
 * The only door to the engine. The UI calls these functions and never imports
 * `@u1-hush/core` itself; everything that reads a print file runs in a Web Worker.
 */
import { workerEngine } from './client';
import type { Engine, FileInfo, HushRun, LevelTable, RunHooks, RunRequest } from './types';

export type {
  EncodedPlan,
  Engine,
  EngineOptions,
  FileInfo,
  HushRun,
  LevelTable,
  PlateInfo,
  PlateOutcome,
  QuietLevelId,
  RunHooks,
  RunRequest,
} from './types';
export { CancelledError, EngineError, isCancelled } from './types';
export type { PlanSegment, PlanTimeline } from './plan';
export { decodePlan, planTotals, segmentAt } from './plan';

/**
 * Sample data is opt-in through the page URL (`?mock=1`) and nothing else. The default
 * path is always the real engine, and its errors are shown as they are.
 */
export const SAMPLE_MODE: boolean =
  typeof location !== 'undefined' && new URLSearchParams(location.search).get('mock') === '1';

let engine: Promise<Engine> | null = null;

function getEngine(): Promise<Engine> {
  // The mock is a separate chunk so a normal visit never downloads invented numbers.
  engine ??= SAMPLE_MODE ? import('./mock').then((m) => m.mockEngine) : Promise.resolve(workerEngine);
  return engine;
}

export async function loadLevels(): Promise<LevelTable> {
  return (await getEngine()).loadLevels();
}

export async function inspectFile(file: File, signal?: AbortSignal): Promise<FileInfo> {
  return (await getEngine()).inspect(file, signal);
}

/** Quiet a file. Resolves with the quiet file and its report; rejects with `CancelledError` when aborted. */
export async function runHush(file: File, request: RunRequest, hooks?: RunHooks): Promise<HushRun> {
  return (await getEngine()).run(file, request, hooks);
}
