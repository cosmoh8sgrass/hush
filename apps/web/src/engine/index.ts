/**
 * The only door to the engine. The UI calls these functions and never imports
 * `@u1-hush/core` itself; everything that reads a print file runs in a Web Worker.
 */
import type { TracePair } from '../player/clip';
import { workerEngine } from './client';
import type { Engine, FileInfo, HushRun, LevelTable, RunHooks, RunRequest } from './types';

export type {
  Engine,
  EngineOptions,
  FileInfo,
  HushErrorCode,
  HushRun,
  LevelTable,
  PlateInfo,
  PlateOutcome,
  QuietLevelId,
  RunHooks,
  RunRequest,
} from './types';
export { CancelledError, EngineError, isCancelled } from './types';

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

/** One layer of a result, planned as sliced and as Hush rewrote it, for the replay. */
export async function traceRun(sliced: Blob, slicedName: string, run: HushRun, plate: string, layer: number, signal?: AbortSignal): Promise<TracePair> {
  return (await getEngine()).trace(sliced, slicedName, run, plate, layer, signal);
}

/** One plate of a quiet file as plain G-code, which is the form the printer lists and prints. */
export async function plateGcode(file: Blob, fileName: string, plate: string, signal?: AbortSignal): Promise<Blob> {
  return (await getEngine()).plateGcode(file, fileName, plate, signal);
}
