import type { HushErrorCode } from '@u1-hush/core';
import type { TracePair } from '../player/clip';
import type { PrintShape } from './shape';
import type { FileInfo, HushRun, Measured, MeasureRequest, RunRequest } from './types';

/**
 * One worker belongs to one opened file. It keeps the file and what it has worked out, and it
 * ends when the file is closed, which is also what gives its memory back.
 *
 * Files cross as a `File` or `Blob`: a handle, not bytes. The page never holds a print file in
 * its own memory.
 */
export type DeskRequest =
  | { type: 'open'; file: File }
  | ({ type: 'measure' } & MeasureRequest)
  | ({ type: 'make'; id: number } & RunRequest)
  | { type: 'trace'; id: number; run: number; plate: string; quiet: Blob; layer: number };

export type DeskEvent =
  | { type: 'opened'; info: FileInfo }
  | { type: 'measured'; measured: Measured }
  | { type: 'shape'; plate: string; shape: PrintShape }
  | { type: 'progress'; fraction: number; stage: string }
  | { type: 'made'; run: HushRun }
  | { type: 'traced'; id: number; pair: TracePair }
  /**
   * `code` is the engine's stable code when it refused the file on purpose. `id` is the job that
   * failed, or null when it was opening or measuring the file.
   */
  | { type: 'failed'; id: number | null; message: string; code: HushErrorCode | null };
