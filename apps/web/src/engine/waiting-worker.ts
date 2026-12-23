import type { HushRun } from './types';
import { addWait } from './waiting';

declare const self: DedicatedWorkerGlobalScope;

export type WaitingAnswer = { run: HushRun } | { problem: string };

self.onmessage = ({ data: { run, seconds } }: MessageEvent<{ run: HushRun; seconds: number }>) => {
  const answer = (said: WaitingAnswer): void => self.postMessage(said);
  addWait(run, seconds).then(
    (waiting) => answer({ run: waiting }),
    (error: unknown) => answer({ problem: error instanceof Error ? error.message : String(error) }),
  );
};
