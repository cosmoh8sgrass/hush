import { FAST_SPEED, openPrintFile, profileOf, type PrintFile, type Profile } from '@u1-hush/core';
import { indexGcode } from '@u1-hush/sim';
import { shapeOf, type PrintShape } from './shape';

declare const self: DedicatedWorkerGlobalScope;

/** The speeds the page counts the time above, mm/s: the same as `hush compare`. */
const SPEEDS = [100, FAST_SPEED, 300];

/** What a print does, plate by plate, without changing it. */
export interface PlateProfile {
  plate: string;
  profile: Profile;
  /** The slicer's settings, as the file states them. */
  settings: Record<string, string>;
  shape: PrintShape;
}

export type ProfileRequest = { type: 'open'; file: File; plate: string | undefined } | { type: 'plan'; plate: string };
export type ProfileEvent =
  | { type: 'opened'; plates: string[] }
  | { type: 'progress'; fraction: number }
  | ({ type: 'planned' } & PlateProfile)
  | { type: 'failed'; message: string };

const post = (event: ProfileEvent, transfer: Transferable[] = []): void => self.postMessage(event, transfer);
let file: PrintFile | null = null;

function plan(name: string): void {
  const gcode = file?.plates.find((plate) => plate.name === name)?.gcode;
  if (!gcode) throw new Error(`This file has no plate named "${name}".`);
  const index = indexGcode(gcode);
  const profile = profileOf(gcode, SPEEDS, { index, onProgress: (fraction) => post({ type: 'progress', fraction }) });
  if (profile.printTime === 0) throw new Error('Nothing in this file prints. Export the sliced file from the slicer again.');
  const shape = shapeOf(gcode, index);
  post({ type: 'planned', plate: name, profile, settings: index.meta.config, shape }, [shape.lines.buffer, shape.tools.buffer, shape.starts.buffer, shape.tops.buffer]);
}

self.onmessage = async ({ data }: MessageEvent<ProfileRequest>) => {
  try {
    if (data.type === 'plan') return plan(data.plate);
    file = openPrintFile(new Uint8Array(await data.file.arrayBuffer()), data.file.name);
    const plates = file.plates.map(({ name }) => name);
    post({ type: 'opened', plates });
    plan(data.plate !== undefined && plates.includes(data.plate) ? data.plate : (plates[0] as string));
  } catch (error) {
    post({ type: 'failed', message: error instanceof Error && error.message !== '' ? error.message : String(error) });
  }
};
