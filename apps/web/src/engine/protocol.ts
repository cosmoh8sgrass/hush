import type { HushErrorCode } from '@u1-hush/core';
import type { TracePair } from '../player/clip';
import type { EngineOptions, FileInfo, LevelTable, PlateOutcome } from './types';

/**
 * One worker handles one request and is then discarded. That keeps cancellation simple
 * (terminate the worker) and returns the memory of a large file as soon as the job ends.
 *
 * The file crosses as a `File` or `Blob`: a handle, not bytes. The worker reads it, so
 * the main thread never holds the print file in memory.
 */
export type WorkerRequest =
  | { type: 'levels' }
  | { type: 'inspect'; file: File }
  | { type: 'run'; file: File; plates: string[] | 'all'; options: EngineOptions }
  | { type: 'plate'; file: Blob; fileName: string; plate: string }
  | { type: 'trace'; sliced: Blob; slicedName: string; quiet: Blob; quietName: string; plate: string; layer: number };

/** A result the worker hands over without copying: the given range of a transferred buffer. */
export interface TransferredBytes {
  buffer: ArrayBuffer;
  byteOffset: number;
  byteLength: number;
}

export type WorkerResponse =
  | { type: 'levels'; levels: LevelTable }
  | { type: 'inspected'; info: FileInfo }
  | { type: 'progress'; fraction: number; stage: string }
  | ({ type: 'done'; fileName: string; kind: FileInfo['kind']; plates: PlateOutcome[] } & TransferredBytes)
  | ({ type: 'plate' } & TransferredBytes)
  | { type: 'traced'; pair: TracePair }
  /** `code` is the engine's stable code when it refused the file on purpose, otherwise null. */
  | { type: 'error'; message: string; code: HushErrorCode | null };
