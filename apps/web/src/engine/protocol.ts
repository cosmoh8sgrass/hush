import type { EngineOptions, FileInfo, LevelTable, PlateOutcome } from './types';

/**
 * One worker handles one request and is then discarded. That keeps cancellation simple
 * (terminate the worker) and returns the memory of a large file as soon as the job ends.
 *
 * The file crosses as a `File`: a handle, not bytes. The worker reads it, so the main
 * thread never holds the print file in memory.
 */
export type WorkerRequest =
  | { type: 'levels' }
  | { type: 'inspect'; file: File }
  | { type: 'run'; file: File; plates: string[] | 'all'; options: EngineOptions };

export type WorkerResponse =
  | { type: 'levels'; levels: LevelTable }
  | { type: 'inspected'; info: FileInfo }
  | { type: 'progress'; fraction: number; stage: string }
  | {
      type: 'done';
      /** Transferred, not copied. The quiet file is the given range of this buffer. */
      buffer: ArrayBuffer;
      byteOffset: number;
      byteLength: number;
      fileName: string;
      plates: PlateOutcome[];
    }
  /** `code` is the engine's stable code when it refused the file on purpose, otherwise null. */
  | { type: 'error'; message: string; code: string | null };
