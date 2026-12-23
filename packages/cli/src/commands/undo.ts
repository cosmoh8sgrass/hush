import { existsSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { HUSH_VERSION, isHushed, savePrintFile, unhush } from '@u1-hush/core';
import type { PrintFile } from '@u1-hush/core';
import { indexGcode } from '@u1-hush/sim';
import { parseArgs } from '../args.js';
import { EXIT, RefusedError, UsageError, reasonFor } from '../errors.js';
import { openInput, openPiped, restoredPath, writeOutput, writePiped } from '../files.js';
import type { Opened } from '../files.js';
import { bytes as bytesText } from '../format.js';
import { expandInputs } from '../inputs.js';
import { printOut } from '../terminal.js';

export const SPEC = { flags: ['in-place', 'json', 'quiet'], values: ['output'], short: { o: 'output' } } as const;

function same(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && Buffer.compare(a, b) === 0;
}

/** One file put back. `written` is false when the sliced file was already there. */
interface Undone {
  input: string;
  kind: PrintFile['kind'];
  output: string;
  written: boolean;
  plates: string[];
  bytes: number;
}

interface Sliced {
  plates: string[];
  bytes: Uint8Array;
}

/** The file as the slicer wrote it, or null when it has no Hush marks. */
function slicedOf(input: Opened): Sliced | null {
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
  if (restored.size === 0) return null;
  return { plates: [...restored.keys()], bytes: savePrintFile(input.bytes, input.file, restored, { predictedSeconds: slicerSeconds }) };
}

/** Null when the file has no Hush marks. */
function undoOne(path: string, inPlace: boolean, explicit: string | undefined): Undone | null {
  const input = openInput(path);
  const sliced = slicedOf(input);
  if (sliced === null) return null;
  const output = sliced.bytes;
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
  return { input: input.path, kind: input.file.kind, output: target, written, plates: sliced.plates, bytes: output.byteLength };
}

function undoGroup(paths: readonly string[], inPlace: boolean, say: (lines: string[], data: object) => void): number {
  const undone: Undone[] = [];
  const refused: Array<{ input: string; error: string }> = [];
  let untouched = 0;
  for (const path of paths) {
    try {
      const one = undoOne(path, inPlace, undefined);
      if (one === null) untouched++;
      else undone.push(one);
    } catch (error) {
      refused.push({ input: path, error: reasonFor(error) });
    }
  }
  if (undone.length === 0 && refused.length === 0) throw new RefusedError('None of these files has Hush marks, so there is nothing to undo.');
  say(
    [
      ...undone.map((one) => (one.written ? `Restored ${one.output}` : `${one.output} is already the sliced file`)),
      ...refused.map(({ input, error }) => `Refused ${basename(input)}: ${error}`),
      ...(untouched > 0 ? [`${untouched === 1 ? '1 file has' : `${untouched} files have`} no Hush marks and ${untouched === 1 ? 'was' : 'were'} left alone.`] : []),
    ],
    { files: [...undone, ...refused], refused: refused.length },
  );
  return refused.length > 0 ? EXIT.refused : EXIT.ok;
}

export async function undoCommand(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv, SPEC);
  if (args.positionals.length === 0) throw new UsageError('hush undo takes a file, a folder or a wildcard: hush undo <file>');
  const inPlace = args.flags.has('in-place');
  const explicit = args.values.get('output');
  if (inPlace && explicit !== undefined) throw new UsageError('Use either --in-place or -o, not both.');
  const say = (lines: string[], data: object): void => {
    if (args.flags.has('json')) printOut(`${JSON.stringify({ hush: HUSH_VERSION, command: 'undo', ...data }, null, 2)}\n`);
    else if (!args.flags.has('quiet')) printOut(`${lines.join('\n')}\n`);
  };

  if (args.positionals.includes('-')) {
    if (args.positionals.length > 1 || inPlace || explicit !== undefined) throw new UsageError('A pipe carries one print, from the standard input to the standard output: hush undo - < quiet.gcode > sliced.gcode');
    const sliced = slicedOf(await openPiped());
    if (sliced === null) throw new RefusedError('The piped print has no Hush marks, so there is nothing to undo.');
    await writePiped(sliced.bytes);
    return EXIT.ok;
  }

  const { paths, group } = expandInputs(args.positionals, true);
  if (group) {
    if (explicit !== undefined) throw new UsageError('-o names the file for one undo. For several files leave it out, or use --in-place.');
    return undoGroup(paths, inPlace, say);
  }
  const path = paths[0] as string;
  const done = undoOne(path, inPlace, explicit);
  if (done === null) {
    throw new RefusedError(`${basename(path)} has no Hush marks, so there is nothing to undo: it is already as the slicer wrote it.`);
  }
  const head = done.written
    ? `Restored the sliced file: ${done.output} (${bytesText(done.bytes)}).`
    : `${done.output} is already the sliced file, identical to what undo gives. Nothing was written.`;
  const packageNote =
    done.kind === 'gcode3mf'
      ? "Every part of the package has its sliced content again. The ZIP wrapper is packed anew, so the .gcode.3mf itself is not byte-identical to the slicer's."
      : 'It is byte for byte the file the slicer wrote.';
  say([head, packageNote], done);
  return EXIT.ok;
}
