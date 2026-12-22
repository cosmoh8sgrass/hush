import { readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { openPrintFile } from '@u1-hush/core';
import type { Plate, PrintFile } from '@u1-hush/core';
import { RefusedError, UsageError } from './errors.js';

export interface Opened {
  path: string;
  bytes: Uint8Array;
  file: PrintFile;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Asked with `statSync`: Bun's `existsSync` (1.3.4, Windows) says "." is not there. */
export function isFolder(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
}

/** Read a `.gcode` or `.gcode.3mf` from disk. Every failure is reported as one plain sentence. */
export function openInput(path: string): Opened {
  let bytes: Uint8Array;
  try {
    if (isFolder(path)) throw new RefusedError(`${path} is a folder. Give Hush a .gcode or .gcode.3mf file.`);
    bytes = new Uint8Array(readFileSync(path));
  } catch (error) {
    if (error instanceof RefusedError) throw error;
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') throw new RefusedError(`There is no file at ${path}. Check the path and try again.`);
    if (code === 'EACCES' || code === 'EPERM') throw new RefusedError(`${path} cannot be read: permission denied.`);
    throw new RefusedError(`${path} cannot be read: ${describe(error)}`);
  }
  try {
    return { path, bytes, file: openPrintFile(bytes, basename(path)) };
  } catch (error) {
    throw new RefusedError(describe(error));
  }
}

/** A print handed over on the standard input, for a pipe. */
export async function openPiped(): Promise<Opened> {
  if (process.stdin.isTTY === true) throw new UsageError('"-" reads a print from a pipe, and nothing is piped in: hush - < in.gcode > out.gcode');
  const parts: Buffer[] = [];
  for await (const part of process.stdin) parts.push(part as Buffer);
  const bytes = new Uint8Array(Buffer.concat(parts));
  if (bytes.byteLength === 0) throw new RefusedError('Nothing came through the pipe. Hush needs a .gcode or .gcode.3mf on its standard input.');
  try {
    return { path: '-', bytes, file: openPrintFile(bytes, 'the piped file') };
  } catch (error) {
    throw new RefusedError(describe(error));
  }
}

/** Write a print to the standard output. A reader that stops early (`| head`) is not a fault. */
export function writePiped(bytes: Uint8Array): Promise<void> {
  if (process.stdout.isTTY === true) throw new UsageError('The print would fill this window. Send it on (hush - < in.gcode > out.gcode) or name a file with -o.');
  return new Promise((resolve, reject) => {
    const done = (error?: Error | null): void => {
      if (!error || (error as NodeJS.ErrnoException).code === 'EPIPE') resolve();
      else reject(new RefusedError(`The standard output cannot be written: ${error.message}`));
    };
    process.stdout.on('error', done);
    process.stdout.write(bytes, done);
  });
}

export function writeOutput(path: string, bytes: Uint8Array): void {
  try {
    writeFileSync(path, bytes);
  } catch (error) {
    throw new RefusedError(`${path} cannot be written: ${describe(error)}`);
  }
}

/**
 * The same, but the file appears in one step: whoever looks at the folder sees the old one or the
 * whole new one, never a half. The name in between is not one a slicer or a printer takes for a print.
 */
export function writeWhole(path: string, bytes: Uint8Array): void {
  const part = `${path}.part`;
  try {
    writeFileSync(part, bytes);
    renameSync(part, path);
  } catch (error) {
    rmSync(part, { force: true });
    throw new RefusedError(`${path} cannot be written: ${describe(error)}`);
  }
}

const BODY_START = '; EXECUTABLE_BLOCK_START';
const BODY_END = '; EXECUTABLE_BLOCK_END';

/**
 * Whether a print breaks off before its end: a copy that was interrupted, or a disk that was full.
 * Such a file loads and prints, and stops with the heaters on, because the lines that switch them
 * off are the last ones. Orca puts a mark on both sides of the print, and the second is missing.
 */
export function isCutOff(gcode: Uint8Array): boolean {
  const text = Buffer.from(gcode.buffer, gcode.byteOffset, gcode.byteLength);
  return text.lastIndexOf(BODY_END) < 0 && text.includes(BODY_START);
}

export const CUT_OFF = 'This print is not complete: the file breaks off before the lines that end the print and switch the heaters off. Export it again, or copy it again.';

/** Number of a 3MF plate member: "plate_3.gcode" is 3. A bare `.gcode` has no number. */
export function plateNumber(plate: Plate): number | null {
  const m = /^plate_(\d+)\.gcode$/.exec(plate.name);
  return m ? Number(m[1]) : null;
}

/** The plates to work on: all of them, or the one `--plate N` names. */
export function choosePlates(file: PrintFile, plate: string | undefined): Plate[] {
  if (plate === undefined) return file.plates;
  if (!/^\d+$/.test(plate)) throw new UsageError(`--plate "${plate}" is not a plate number. Use a whole number such as 1.`);
  const wanted = Number(plate);
  if (file.kind === 'gcode') {
    throw new UsageError(`--plate is for .gcode.3mf files with several plates; ${file.fileName} is a plain G-code file.`);
  }
  const found = file.plates.find((p) => plateNumber(p) === wanted);
  if (!found) {
    const have = file.plates.map((p) => plateNumber(p)).join(', ');
    throw new RefusedError(`${file.fileName} has no plate ${wanted}. It has plate ${have}.`);
  }
  return [found];
}

/** The plate of a command that works on one: the only one, or the one `--plate N` names. `verb` is for the question. */
export function onePlate(file: PrintFile, plate: string | undefined, verb: string): Plate {
  const chosen = choosePlates(file, plate);
  if (chosen.length !== 1) throw new UsageError(`${file.fileName} has plates ${chosen.map(plateNumber).join(', ')}. Say which one to ${verb} with --plate N.`);
  return chosen[0] as Plate;
}

/** Extensions a print file can end in, longest first. `.g` and `.gco` are the other names Moonraker takes for G-code. */
const EXTENSIONS = ['.gcode.3mf', '.gcode', '.3mf', '.gco', '.g'];

/** File name split so a suffix can go before the extension. `.gcode.3mf` is one extension: the printer picks its loader from all of it. */
export function splitName(fileName: string, kind: PrintFile['kind']): { stem: string; ext: string } {
  const lower = fileName.toLowerCase();
  for (const ext of EXTENSIONS) {
    if (lower.endsWith(ext) && fileName.length > ext.length) {
      return { stem: fileName.slice(0, fileName.length - ext.length), ext: fileName.slice(fileName.length - ext.length) };
    }
  }
  return { stem: fileName, ext: kind === 'gcode3mf' ? '.gcode.3mf' : '.gcode' };
}

export const HUSH_SUFFIX = '_hush';

/**
 * Where the quiet file goes when no output path is given: `<name>_hush.<ext>` next to the
 * input. The rule has no exceptions, so the input itself is never the default target, not
 * even for a file Hush has processed before.
 */
export function quietPath(inputPath: string, kind: PrintFile['kind']): string {
  const { stem, ext } = splitName(basename(inputPath), kind);
  return join(dirname(inputPath), `${stem}${HUSH_SUFFIX}${ext}`);
}

/** Where `hush undo` writes: the `_hush` suffix dropped, or `_sliced` added when there is none to drop. */
export function restoredPath(inputPath: string, kind: PrintFile['kind']): string {
  const { stem, ext } = splitName(basename(inputPath), kind);
  const name = stem.endsWith(HUSH_SUFFIX) && stem.length > HUSH_SUFFIX.length ? stem.slice(0, -HUSH_SUFFIX.length) : `${stem}_sliced`;
  return join(dirname(inputPath), `${name}${ext}`);
}
