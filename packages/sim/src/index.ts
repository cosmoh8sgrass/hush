export type * from './types.js';

import type { GcodeIndex, MachineModel, SimOptions, Simulation } from './types.js';

/** The stock U1 on firmware 2.2.0. */
export const U1_MACHINE: MachineModel = undefined as unknown as MachineModel;

/** Build the structural index of a file: metadata, layer byte ranges, tool-change blocks. */
export function indexGcode(_source: Uint8Array): GcodeIndex {
  throw new Error('not implemented');
}

/** Plan the whole file the way the firmware would and return timing and exposure numbers. */
export function simulate(_source: Uint8Array, _options?: SimOptions): Simulation {
  throw new Error('not implemented');
}
