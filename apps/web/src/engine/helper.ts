import { HushSession } from '@u1-hush/core';
import type { HelperEvent, HelperRequest } from './crew';
import { practise } from './practice';

declare const self: DedicatedWorkerGlobalScope;

const sessions = new Map<string, HushSession>();
const tell = (event: HelperEvent, transfer: Transferable[] = []): void => self.postMessage(event, transfer);

self.onmessage = ({ data: { job, gcode } }: MessageEvent<HelperRequest>) => {
  try {
    if (gcode) sessions.set(job.plate, new HushSession(gcode));
    const session = sessions.get(job.plate);
    if (!session) throw new Error(`The helper has no plate named "${job.plate}".`);
    const run = session.handOver(job.level, job, (fraction) => tell({ type: 'progress', fraction }));
    tell({ type: 'done', run }, run?.output ? [run.output.buffer] : []);
  } catch (error) {
    tell({ type: 'failed', message: error instanceof Error ? error.message : String(error) });
  }
};

practise();
