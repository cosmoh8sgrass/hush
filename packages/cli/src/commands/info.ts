import { basename } from 'node:path';
import { HUSH_VERSION, isHushed, readHushHeader, unhush, waitOf } from '@u1-hush/core';
import { simulate } from '@u1-hush/sim';
import { parseArgs } from '../args.js';
import { EXIT, RefusedError, UsageError } from '../errors.js';
import { openInput } from '../files.js';
import { bytes as bytesText, duration } from '../format.js';
import { printOut } from '../terminal.js';

export const SPEC = { flags: ['json'], values: [] } as const;

interface PlateInfo {
  name: string;
  bytes: number;
  slicer: string | null;
  printerModel: string | null;
  isU1: boolean;
  filamentTypes: string[];
  layers: number;
  toolChanges: number;
  /** The slicer's own estimate for the sliced file, seconds. Hush rewrites the estimate in its output, so for a Hush file this is read from the sliced original. */
  slicerEstimateSeconds: number | null;
  /** Hush's prediction for the file as it is, seconds. */
  predictedSeconds: number;
  /** The print stands still this long after start is pressed, because Hush made it wait. */
  waitSeconds: number;
  hush: null | {
    version: string;
    /** The `; hush:` lines of the file, as written. */
    plan: string[];
    /** Hush's prediction for the sliced original, seconds. */
    slicedSeconds: number;
  };
}

function inspect(name: string, gcode: Uint8Array): PlateInfo {
  const sim = simulate(gcode);
  const meta = sim.index.meta;
  let hush: PlateInfo['hush'] = null;
  let slicerEstimateSeconds = meta.slicerEstimateSec;
  if (isHushed(gcode)) {
    const header = readHushHeader(gcode);
    let sliced: Uint8Array;
    try {
      sliced = unhush(gcode);
    } catch (error) {
      throw new RefusedError(error instanceof Error ? error.message : String(error));
    }
    const original = simulate(sliced);
    slicerEstimateSeconds = original.index.meta.slicerEstimateSec;
    hush = { version: header?.version ?? '', plan: header?.lines ?? [], slicedSeconds: original.total.time };
  }
  return {
    name,
    bytes: gcode.byteLength,
    slicer: meta.slicer,
    printerModel: meta.printerModel,
    isU1: meta.isU1,
    filamentTypes: meta.filamentTypes,
    layers: sim.layers.length,
    toolChanges: sim.total.toolChanges,
    slicerEstimateSeconds,
    predictedSeconds: sim.total.time,
    waitSeconds: waitOf(gcode) ?? 0,
    hush,
  };
}

function plateText(plate: PlateInfo, heading: string | null): string[] {
  const row = (label: string, value: string): string => `  ${label.padEnd(11)}${value}`;
  const lines: string[] = heading === null ? [] : [heading];
  const printer = plate.printerModel ?? 'a printer the file does not name';
  lines.push(row('Sliced', `${plate.slicer ? `by ${plate.slicer} ` : ''}for ${printer}${plate.isU1 ? '' : ' (not a Snapmaker U1: Hush refuses it unless forced)'}`));
  lines.push(row('Print', `${plate.layers} layers, ${plate.toolChanges} tool changes, ${plate.filamentTypes.length > 0 ? plate.filamentTypes.join(' + ') : 'filament not named'}`));
  const slicer =
    plate.slicerEstimateSeconds === null
      ? 'the slicer gave no estimate'
      : `the slicer's estimate${plate.hush === null ? '' : ' for the sliced file'} was ${duration(plate.slicerEstimateSeconds)}`;
  lines.push(row('Time', `Hush predicts ${duration(plate.predictedSeconds)}; ${slicer}`));
  if (plate.waitSeconds > 0) lines.push(row('Waits', `${duration(plate.waitSeconds)} after start is pressed, before anything heats up or moves; not counted in the time above`));
  if (plate.hush === null) {
    lines.push(row('Hush', 'not processed: the file is as the slicer wrote it'));
  } else {
    const added = plate.predictedSeconds - plate.hush.slicedSeconds;
    lines.push(row('Hush', `processed by Hush ${plate.hush.version || '(version not recorded)'}; the sliced original is predicted at ${duration(plate.hush.slicedSeconds)}, so this adds ${duration(added)}`));
    for (const line of plate.hush.plan) lines.push(row('', line));
  }
  return lines;
}

export function infoCommand(argv: readonly string[]): number {
  const args = parseArgs(argv, SPEC);
  if (args.positionals.length !== 1) throw new UsageError('hush info takes one file: hush info <file>');
  const input = openInput(args.positionals[0] as string);
  const plates = input.file.plates.map((plate) => inspect(plate.name, plate.gcode));

  if (args.flags.has('json')) {
    const result = { hush: HUSH_VERSION, command: 'info', input: input.path, kind: input.file.kind, bytes: input.bytes.byteLength, plates };
    printOut(`${JSON.stringify(result, null, 2)}\n`);
    return EXIT.ok;
  }
  const kind = input.file.kind === 'gcode3mf' ? `.gcode.3mf package with ${plates.length === 1 ? '1 plate' : `${plates.length} plates`}` : 'G-code file';
  const lines = [`${basename(input.path)}: ${kind}, ${bytesText(input.bytes.byteLength)}`];
  for (const plate of plates) lines.push(...plateText(plate, input.file.kind === 'gcode3mf' ? plate.name : null));
  lines.push('Predicted times include heating and the start routine, which are estimates.');
  printOut(`${lines.join('\n')}\n`);
  return EXIT.ok;
}
