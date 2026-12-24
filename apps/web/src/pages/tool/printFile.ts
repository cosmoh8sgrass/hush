import type { HushRun } from '../../engine';
import { plateFileName } from '../../lib/format';

export interface PrintFile {
  name: string;
  content: Blob;
}

/** What goes to the printer: every plate as plain G-code, because the printer leaves a `.gcode.3mf` out of its list. */
export function printFiles(run: HushRun): PrintFile[] {
  if (run.kind === 'gcode') return [{ name: run.fileName, content: run.output }];
  return run.plates.map((plate) => ({ name: plateFileName(run.fileName, plate.name, run.plates.length), content: plate.gcode }));
}

/** The file of one plate. */
export function printFileOf(run: HushRun, plate: string): PrintFile {
  const file = printFiles(run)[run.plates.findIndex(({ name }) => name === plate)];
  if (!file) throw new Error(`no plate ${plate}`);
  return file;
}
