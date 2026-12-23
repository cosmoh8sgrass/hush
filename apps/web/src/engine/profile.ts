import type { ProfileEvent, ProfileRequest } from './profile-worker';

export type { PlateProfile } from './profile-worker';

export interface ProfileDesk {
  /** Plan another plate of the file. */
  plan: (plate: string) => void;
  close: () => void;
}

/** One file in a worker of its own, so that two files are planned at the same time and the page stays free. */
export function openProfile(file: File, plate: string | undefined, listener: (event: ProfileEvent) => void): ProfileDesk {
  const worker = new Worker(new URL('./profile-worker.ts', import.meta.url), { type: 'module' });
  const send = (request: ProfileRequest): void => worker.postMessage(request);
  worker.onmessage = ({ data }: MessageEvent<ProfileEvent>) => listener(data);
  worker.onerror = (event) => {
    event.preventDefault();
    listener({ type: 'failed', message: 'The file could not be planned. The browser may have run out of memory for a file of this size.' });
  };
  send({ type: 'open', file, plate });
  return { plan: (name) => send({ type: 'plan', plate: name }), close: () => worker.terminate() };
}
