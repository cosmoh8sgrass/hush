import { hireCrew } from './crew';
import { DeskWork } from './desk';
import { practise } from './practice';
import type { DeskRequest } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

const desk = new DeskWork((event, transfer = []) => self.postMessage(event, transfer), hireCrew(), wake);

/** Wakes the loop after the messages that are already waiting. */
const turn = new MessageChannel();
let working = false;

turn.port1.onmessage = async () => {
  if (await desk.step()) turn.port2.postMessage(null);
  else working = false;
};

function wake(): void {
  if (working) return;
  working = true;
  turn.port2.postMessage(null);
}

self.onmessage = async ({ data }: MessageEvent<DeskRequest>) => {
  if (data.type === 'open') await desk.open(data.file);
  else desk.take(data);
  wake();
};

practise();
