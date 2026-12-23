import { openPrintFile, savePrintFile, withWait } from '@u1-hush/core';
import type { HushRun } from './types';

const bytesOf = async (blob: Blob): Promise<Uint8Array<ArrayBuffer>> => new Uint8Array(await blob.arrayBuffer());

/** The same quiet file, with each plate Hush made standing still for `seconds` after start is pressed. */
export async function addWait(run: HushRun, seconds: number): Promise<HushRun> {
  const plates = await Promise.all(
    run.plates.map(async (plate) => {
      const waiting = withWait(await bytesOf(plate.gcode), seconds, plate.report.after.time);
      return { ...plate, gcode: new Blob([waiting as Uint8Array<ArrayBuffer>], { type: plate.gcode.type }), waiting };
    }),
  );
  const outcomes = plates.map(({ waiting: _, ...plate }) => plate);
  const [first] = outcomes;
  if (run.kind === 'gcode' && first) return { ...run, output: first.gcode, plates: outcomes };
  const bytes = await bytesOf(run.output);
  const outputs = new Map(plates.map(({ name, waiting }) => [name, waiting]));
  const predictedSeconds = new Map(plates.map(({ name, report }) => [name, report.after.time + Math.round(seconds)]));
  const output = savePrintFile(bytes, openPrintFile(bytes, run.fileName), outputs, { predictedSeconds });
  return { ...run, output: new Blob([output as Uint8Array<ArrayBuffer>], { type: run.output.type }), plates: outcomes };
}
