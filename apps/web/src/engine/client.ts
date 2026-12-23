import type { DeskEvent, DeskRequest } from './protocol';
import type { FileProof } from '@u1-hush/core';
import { CancelledError, EngineError, type Desk, type DeskListener, type EngineOptions, type HushRun, type LayerTrace, type Measured, type MeasureRequest, type PlateOutcome, type RunRequest } from './types';
import type { ProofAnswer, ProofQuestion } from './proof-worker';
import type { WaitingAnswer } from './waiting-worker';

const startWorker = (): Worker => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });

/** A worker that has loaded the engine and waits for a file. */
let spare: Worker | null = null;

/** Load the engine before it is needed, so that opening a file starts with the file. */
export function warmUp(): void {
  spare ??= startWorker();
}

interface Waiting<T> {
  id: number;
  resolve: (value: T) => void;
  reject: (error: Error) => void;
}

/** Holds the latest question of one kind. A newer one drops it. */
class Slot<T> {
  private waiting: Waiting<T> | null = null;

  ask(id: number): Promise<T> {
    this.drop(new CancelledError());
    return new Promise<T>((resolve, reject) => (this.waiting = { id, resolve, reject }));
  }

  answer(id: number, value: T): void {
    if (this.waiting?.id !== id) return;
    this.waiting.resolve(value);
    this.waiting = null;
  }

  fail(id: number, error: Error): void {
    if (this.waiting?.id === id) this.drop(error);
  }

  drop(error: Error): void {
    this.waiting?.reject(error);
    this.waiting = null;
  }
}

export function openDesk(file: File, listener: DeskListener = {}): Desk {
  const worker = spare ?? startWorker();
  spare = null;
  const send = (request: DeskRequest): void => worker.postMessage(request);
  const runs = new Slot<HushRun>();
  const traces = new Slot<LayerTrace>();
  let next = 1;

  const close = (error: Error = new CancelledError()): void => {
    worker.terminate();
    runs.drop(error);
    traces.drop(error);
  };
  const broken = (error: Error): void => {
    close(error);
    listener.onFail?.(error);
  };

  worker.onmessage = ({ data }: MessageEvent<DeskEvent>) => {
    switch (data.type) {
      case 'opened':
        return listener.onOpen?.(data.info);
      case 'measured':
        return listener.onMeasured?.(data.measured);
      case 'shape':
        return listener.onShape?.(data.plate, data.shape);
      case 'progress':
        return listener.onProgress?.(data.fraction, data.stage);
      case 'made':
        return runs.answer(data.run.id, data.run);
      case 'traced':
        return traces.answer(data.id, data.trace);
      case 'failed': {
        const error = new EngineError(data.message, data.code);
        if (data.id === null) {
          // Without its times a file cannot be made either.
          runs.drop(error);
          listener.onFail?.(error);
        } else {
          runs.fail(data.id, error);
          traces.fail(data.id, error);
        }
      }
    }
  };
  worker.onerror = (event) => {
    event.preventDefault();
    broken(stopped(event));
  };
  worker.onmessageerror = () => broken(new EngineError('The engine sent a result that could not be read.', 'unreadable'));

  send({ type: 'open', file });
  return {
    measure: (request: MeasureRequest) => send({ type: 'measure', ...request }),
    make: (request: RunRequest) => {
      const id = next++;
      send({ type: 'make', id, ...request });
      return runs.ask(id);
    },
    trace: (outcome, layer) => {
      const id = next++;
      send({ type: 'trace', id, run: outcome.run, plate: outcome.name, quiet: outcome.gcode, layer });
      return traces.ask(id);
    },
    close: () => close(),
  };
}

/** Whether Hush made a file. False for one the engine cannot open. */
export function isQuietFile(file: File): Promise<boolean> {
  return new Promise((resolve) => {
    const desk = openDesk(file, {
      onOpen: (info) => {
        desk.close();
        resolve(info.sliced !== null);
      },
      onFail: () => {
        desk.close();
        resolve(false);
      },
    });
  });
}

/** Make every plate of one file quiet and be done with the original. `onMeasured` hears the layer times on the way. */
export async function runHush(file: File, options: EngineOptions, signal: AbortSignal, onMeasured?: (measured: Measured) => void): Promise<HushRun> {
  let desk: Desk | null = null;
  try {
    return await new Promise<HushRun>((resolve, reject) => {
      signal.throwIfAborted();
      signal.addEventListener('abort', () => reject(new CancelledError()), { once: true });
      desk = openDesk(file, {
        onFail: reject,
        ...(onMeasured ? { onMeasured } : {}),
        onOpen: (info) => desk?.make({ plates: info.plates.map((plate) => plate.name), options, times: onMeasured !== undefined }).then(resolve, reject),
      });
    });
  } finally {
    (desk as Desk | null)?.close();
  }
}

/** The same quiet file for a printer that is started now and is to begin in `seconds`. */
export async function waitingRun(run: HushRun, seconds: number): Promise<HushRun> {
  const worker = new Worker(new URL('./waiting-worker.ts', import.meta.url), { type: 'module' });
  const answer = await askOnce<WaitingAnswer>(worker, { run, seconds });
  if ('problem' in answer) throw new Error(answer.problem);
  return answer.run;
}

/** Whether a quiet plate is still the print in `sliced`, the file it was made from. */
export async function proveRun(sliced: Blob, { name, gcode, report }: PlateOutcome, signal: AbortSignal): Promise<FileProof> {
  const worker = new Worker(new URL('./proof-worker.ts', import.meta.url), { type: 'module' });
  const question: ProofQuestion = { sliced, plate: name, quiet: gcode, quietLayers: report.layers.map((layer) => layer.level !== 'normal') };
  const answer = await askOnce<ProofAnswer>(worker, question, signal);
  if ('problem' in answer) throw new Error(answer.problem);
  return answer.proof;
}

/** A worker that fails without a word was never there. */
const stopped = ({ message }: ErrorEvent): Error => (message ? new Error(message) : new EngineError('The engine could not be started.', 'not-started'));

/** One question to a worker of its own, which ends with the answer. */
function askOnce<T>(worker: Worker, question: unknown, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<T>) => resolve(data);
    worker.onerror = (event) => {
      event.preventDefault();
      reject(stopped(event));
    };
    signal?.addEventListener('abort', () => reject(new CancelledError()), { once: true });
    worker.postMessage(question);
  }).finally(() => worker.terminate());
}
