import { indexGcode } from '@u1-hush/sim';
import { savePrintFile } from './container.js';
import { isHushed } from './marker.js';
import type { PrintFile } from './types.js';
import { unhush } from './unhush.js';

export interface RestoredFile {
  bytes: Uint8Array;
  /** Names of the plates that carried Hush marks. */
  plates: string[];
}

/**
 * The print file with every plate as the slicer wrote it, or null when none carries Hush marks.
 * A `.gcode` comes back byte for byte. In a package every member has its sliced content again,
 * the print time for the printer's screen included, but the ZIP around them is packed anew.
 */
export function restorePrintFile(bytes: Uint8Array, file: PrintFile): RestoredFile | null {
  const restored = new Map<string, Uint8Array>();
  const predictedSeconds = new Map<string, number>();
  for (const { name, gcode } of file.plates) {
    if (!isHushed(gcode)) continue;
    const sliced = unhush(gcode);
    restored.set(name, sliced);
    const estimate = file.kind === 'gcode3mf' ? indexGcode(sliced).meta.slicerEstimateSec : null;
    if (estimate !== null) predictedSeconds.set(name, estimate);
  }
  return restored.size === 0 ? null : { bytes: savePrintFile(bytes, file, restored, { predictedSeconds }), plates: [...restored.keys()] };
}
