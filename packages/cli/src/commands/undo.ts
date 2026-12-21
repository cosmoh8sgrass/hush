import { existsSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { HUSH_VERSION, isHushed, savePrintFile, unhush } from '@u1-hush/core';
import { indexGcode } from '@u1-hush/sim';
import { parseArgs } from '../args.js';
import { EXIT, RefusedError, UsageError } from '../errors.js';
import { openInput, restoredPath, writeOutput } from '../files.js';
import { bytes as bytesText } from '../format.js';

const SPEC = { flags: ['in-place', 'json', 'quiet'], values: ['output'], short: { o: 'output' } } as const;

function same(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && Buffer.compare(a, b) === 0;
}

export function undoCommand(argv: readonly string[]): number {
  const args = parseArgs(argv, SPEC);
  if (args.positionals.length !== 1) throw new UsageError('hush undo takes one file: hush undo <file>');
  const inPlace = args.flags.has('in-place');
  const explicit = args.values.get('output');
  if (inPlace && explicit !== undefined) throw new UsageError('Use either --in-place or -o, not both.');

  const input = openInput(args.positionals[0] as string);
  const restored = new Map<string, Uint8Array>();
  // A package shows the slicer's own estimate on the printer's screen; undo puts that back too.
  const slicerSeconds = new Map<string, number>();
  for (const plate of input.file.plates) {
    if (!isHushed(plate.gcode)) continue;
    let sliced: Uint8Array;
    try {
      sliced = unhush(plate.gcode);
    } catch (error) {
      throw new RefusedError(error instanceof Error ? error.message : String(error));
    }
    restored.set(plate.name, sliced);
    const estimate = indexGcode(sliced).meta.slicerEstimateSec;
    if (estimate !== null) slicerSeconds.set(plate.name, estimate);
  }
  if (restored.size === 0) {
    throw new RefusedError(`${basename(input.path)} has no Hush marks, so there is nothing to undo: it is already as the slicer wrote it.`);
  }

  const output = savePrintFile(input.bytes, input.file, restored, { predictedSeconds: slicerSeconds });
  const target = inPlace ? input.path : (explicit ?? restoredPath(input.path, input.file.kind));
  if (!inPlace && resolve(target) === resolve(input.path)) {
    throw new UsageError('The output path is the input file. Use --in-place to replace it.');
  }

  // Without -o the name is a guess at where the sliced file lives; never write over a different file there.
  let written = true;
  if (!inPlace && explicit === undefined && existsSync(target)) {
    if (!same(new Uint8Array(readFileSync(target)), output)) {
      throw new RefusedError(`${target} already exists and is a different file. Choose another name with -o.`);
    }
    written = false;
  }
  if (written) writeOutput(target, output);

  const packageNote =
    input.file.kind === 'gcode3mf'
      ? 'Every part of the package has its sliced content again. The ZIP wrapper is packed anew, so the .gcode.3mf itself is not byte-identical to the slicer\'s.'
      : 'It is byte for byte the file the slicer wrote.';
  if (args.flags.has('json')) {
    const result = { hush: HUSH_VERSION, command: 'undo', input: input.path, kind: input.file.kind, output: target, written, plates: [...restored.keys()], bytes: output.byteLength };
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else if (!args.flags.has('quiet')) {
    const head = written
      ? `Restored the sliced file: ${target} (${bytesText(output.byteLength)}).`
      : `${target} is already the sliced file, identical to what undo gives. Nothing was written.`;
    process.stdout.write(`${head}\n${packageNote}\n`);
  }
  return EXIT.ok;
}
