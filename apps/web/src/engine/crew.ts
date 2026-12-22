import type { WholeRun } from '@u1-hush/core';
import type { QuietLevelId, TimingOptions } from './types';

/** The whole of one plate at one level: a rewrite and a simulation that need nothing but the plate. */
export interface QuietJob extends TimingOptions {
  plate: string;
  level: QuietLevelId;
}

/** Someone who does one `QuietJob` at a time while the desk goes on with something else. */
export interface Helper {
  /** `gcode` is called when the helper has not seen the plate before. Null when the level changes nothing. */
  run(job: QuietJob, gcode: () => Uint8Array, onProgress: (fraction: number) => void): Promise<WholeRun | null>;
  dismiss(): void;
}

export interface HelperRequest {
  job: QuietJob;
  /** The plate, the first time. */
  gcode: Uint8Array | null;
}

export type HelperEvent = { type: 'progress'; fraction: number } | { type: 'done'; run: WholeRun | null } | { type: 'failed'; message: string };

class WorkerHelper implements Helper {
  private readonly worker = new Worker(new URL('./helper.ts', import.meta.url), { type: 'module' });
  private readonly plates = new Set<string>();

  run(job: QuietJob, gcode: () => Uint8Array, onProgress: (fraction: number) => void): Promise<WholeRun | null> {
    return new Promise((resolve, reject) => {
      this.worker.onmessage = ({ data }: MessageEvent<HelperEvent>) => {
        if (data.type === 'progress') onProgress(data.fraction);
        else if (data.type === 'done') resolve(data.run);
        else reject(new Error(data.message));
      };
      this.worker.onerror = (event) => {
        event.preventDefault();
        reject(new Error(event.message || 'A helper could not be started.'));
      };
      const copy = this.plates.has(job.plate) ? null : gcode().slice();
      this.plates.add(job.plate);
      this.worker.postMessage({ job, gcode: copy } satisfies HelperRequest, copy ? [copy.buffer] : []);
    });
  }

  dismiss(): void {
    this.worker.terminate();
  }
}

/** Three, because there are three levels. One core stays with the desk itself. */
export function hireCrew(): Helper[] {
  if (typeof Worker === 'undefined') return [];
  return Array.from({ length: Math.min(3, Math.max(0, navigator.hardwareConcurrency - 1)) }, () => new WorkerHelper());
}

/** A helper holds a plate, its quiet copy and the numbers about both. */
const COPIES_PER_HELPER = 3;

/** How many helpers may work on a plate of `bytes` before the device could run short of memory. */
export function crewFor(bytes: number): number {
  // Chromium says how much memory there is, up to 8 GB. The others are taken to have 4.
  const gigabytes = (navigator as { deviceMemory?: number }).deviceMemory ?? 4;
  return Math.floor((gigabytes * 128 * 1024 * 1024) / (COPIES_PER_HELPER * bytes));
}
