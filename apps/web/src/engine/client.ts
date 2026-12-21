import type { WorkerRequest, WorkerResponse } from './protocol';
import {
  CancelledError,
  EngineError,
  type Engine,
  type FileInfo,
  type HushRun,
  type LevelTable,
  type RunHooks,
  type RunRequest,
} from './types';

function startWorker(): Worker {
  return new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
}

/**
 * Run one request on a fresh worker and settle on its final message. `onMessage` returns
 * a value to finish the job, or `undefined` to keep listening (progress).
 */
function ask<T>(
  request: WorkerRequest,
  onMessage: (message: WorkerResponse) => T | undefined,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new CancelledError());
      return;
    }
    let worker: Worker;
    try {
      worker = startWorker();
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
      return;
    }

    const finish = (settle: () => void): void => {
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
      settle();
    };
    // The engine runs synchronously inside the worker, so the only way to stop it is to end the worker.
    const onAbort = (): void => finish(() => reject(new CancelledError()));
    signal?.addEventListener('abort', onAbort, { once: true });

    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const message = event.data;
      if (message.type === 'error') {
        finish(() => reject(new EngineError(message.message, message.code)));
        return;
      }
      let value: T | undefined;
      try {
        value = onMessage(message);
      } catch (error) {
        finish(() => reject(error instanceof Error ? error : new Error(String(error))));
        return;
      }
      if (value !== undefined) {
        const settled = value;
        finish(() => resolve(settled));
      }
    };
    worker.onerror = (event) => {
      event.preventDefault();
      finish(() => reject(new Error(event.message || 'The engine could not be started.')));
    };
    worker.onmessageerror = () => finish(() => reject(new Error('The engine sent a result that could not be read.')));

    worker.postMessage(request);
  });
}

const GCODE_TYPE = 'text/x.gcode';

let levels: Promise<LevelTable> | null = null;

export const workerEngine: Engine = {
  sample: false,

  loadLevels() {
    if (levels) return levels;
    const pending = ask<LevelTable>({ type: 'levels' }, (m) => (m.type === 'levels' ? m.levels : undefined));
    levels = pending;
    // A failure is not cached: the next page visit asks again.
    pending.catch(() => {
      if (levels === pending) levels = null;
    });
    return pending;
  },

  inspect(file: File, signal?: AbortSignal): Promise<FileInfo> {
    return ask<FileInfo>({ type: 'inspect', file }, (m) => (m.type === 'inspected' ? m.info : undefined), signal);
  },

  run(file: File, request: RunRequest, hooks: RunHooks = {}): Promise<HushRun> {
    return ask<HushRun>(
      { type: 'run', file, plates: request.plates, options: request.options },
      (m) => {
        if (m.type === 'progress') {
          hooks.onProgress?.(m.fraction, m.stage);
          return undefined;
        }
        if (m.type !== 'done') return undefined;
        if (m.plates.length === 0) throw new Error('The engine returned no result.');
        return {
          output: new Blob([new Uint8Array(m.buffer, m.byteOffset, m.byteLength)], {
            type: m.kind === 'gcode3mf' ? 'model/3mf' : GCODE_TYPE,
          }),
          fileName: m.fileName,
          kind: m.kind,
          plates: m.plates,
          sample: false,
        };
      },
      hooks.signal,
    );
  },

  trace(sliced, slicedName, run, plate, layer, signal) {
    return ask(
      { type: 'trace', sliced, slicedName, quiet: run.output, quietName: run.fileName, plate, layer },
      (m) => (m.type === 'traced' ? m.pair : undefined),
      signal,
    );
  },

  plateGcode(file: Blob, fileName: string, plate: string, signal?: AbortSignal): Promise<Blob> {
    return ask<Blob>(
      { type: 'plate', file, fileName, plate },
      (m) =>
        m.type === 'plate' ? new Blob([new Uint8Array(m.buffer, m.byteOffset, m.byteLength)], { type: GCODE_TYPE }) : undefined,
      signal,
    );
  },
};
