import { basename } from 'node:path';
import { BREAKS_OFF, breaksOff, HUSH_VERSION, isHushed } from '@u1-hush/core';
import type { Plate, PrintFile } from '@u1-hush/core';
import { parseArgs } from '../args.js';
import { EXIT, RefusedError, UsageError } from '../errors.js';
import { choosePlates, openInput, plateNumber, splitName } from '../files.js';
import { bytes as bytesText } from '../format.js';
import { printerUrl, uploadGcode } from '../moonraker.js';
import type { Uploaded } from '../moonraker.js';
import { printOut } from '../terminal.js';

export const SPEC = { flags: ['json', 'quiet'], values: ['printer', 'plate'] } as const;

export interface SentFile extends Uploaded {
  /** Name the file was uploaded under. */
  fileName: string;
  /** Plate member the G-code came from, for a `.gcode.3mf`; null for a plain G-code file. */
  plate: string | null;
  hushed: boolean;
}

/**
 * The name a plate goes to the printer under.
 *
 * Snapmaker's Moonraker lists only plain G-code in the printer's file list: a `.gcode.3mf`
 * uploaded over HTTP is stored but never shown (seen against the fork in Docker). So a package
 * is sent as its plate's G-code, named as the web app names the same plate.
 */
export function uploadName(file: PrintFile, plate: Plate): string {
  if (file.kind === 'gcode') return file.fileName;
  const { stem } = splitName(file.fileName, file.kind);
  return `${stem}_plate_${plateNumber(plate) ?? 1}.gcode`;
}

export async function sendPlate(address: string, file: PrintFile, plate: Plate): Promise<SentFile> {
  const fileName = uploadName(file, plate);
  const uploaded = await uploadGcode(printerUrl(address), fileName, plate.gcode);
  return { ...uploaded, fileName, plate: file.kind === 'gcode3mf' ? plate.name : null, hushed: isHushed(plate.gcode) };
}

/** What the owner has to do next, and why Hush does not do it for them. */
export function sentText(sent: SentFile): string[] {
  const lines = [`Uploaded ${sent.fileName} (${bytesText(sent.bytes)}) to ${sent.printer}. It is in the printer's file list as ${sent.path}.`];
  if (sent.plate !== null) {
    lines.push(`That is the G-code of ${sent.plate} from the package: the printer's file list shows plain G-code only.`);
  }
  lines.push(
    "Start it on the printer's touchscreen. Hush does not start prints: a print started over the network does not get the U1's automatic filament-to-toolhead mapping.",
  );
  if (sent.printStarted) lines.push('The printer reports that it started the print by itself. Check it now.');
  return lines;
}

/** For a package with several plates the owner has to say which one; a printer runs one plate at a time. */
export function plateToSend(file: PrintFile, plate: string | undefined): Plate {
  const chosen = choosePlates(file, plate);
  if (chosen.length !== 1) {
    const have = file.plates.map((p) => plateNumber(p)).join(', ');
    throw new UsageError(`${file.fileName} has plates ${have}. Say which one to send with --plate N.`);
  }
  return chosen[0] as Plate;
}

export async function sendCommand(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv, SPEC);
  if (args.positionals.length !== 1) throw new UsageError('hush send takes one file: hush send <file> --printer <address>');
  const address = args.values.get('printer');
  if (address === undefined) throw new UsageError("hush send needs the printer's address: --printer 192.168.1.50. Look for it once and keep it: hush find");
  printerUrl(address);

  const input = openInput(args.positionals[0] as string);
  const plate = plateToSend(input.file, args.values.get('plate'));
  if (plate.gcode.byteLength === 0) throw new RefusedError(`${basename(input.path)} is empty.`);
  if (breaksOff(plate.gcode)) throw new RefusedError(`${basename(input.path)}: ${BREAKS_OFF}`);
  const sent = await sendPlate(address, input.file, plate);

  if (args.flags.has('json')) {
    printOut(`${JSON.stringify({ hush: HUSH_VERSION, command: 'send', input: input.path, sent }, null, 2)}\n`);
  } else if (!args.flags.has('quiet')) {
    const lines = sentText(sent);
    if (!sent.hushed) lines.push('Note: Hush has not processed this file. It was sent as it is.');
    printOut(`${lines.join('\n')}\n`);
  }
  return EXIT.ok;
}
