import { networkInterfaces } from 'node:os';
import type { AddressInfo } from 'node:net';
import { basename } from 'node:path';
import { openPrintFile } from '@u1-hush/core';
import type { PrintFile } from '@u1-hush/core';
import { parseArgs } from '../args.js';
import { EXIT, RefusedError, UsageError } from '../errors.js';
import { plateNumber, quietPath } from '../files.js';
import { clock, duration, percent } from '../format.js';
import { HOW_OPTIONS, jobFrom, quiet } from '../job.js';
import { greet, printerUrl, shownUrl, startPrint, uploadGcode } from '../moonraker.js';
import { withPrinter } from '../printers.js';
import { relayServer } from '../relay.js';
import type { Incoming, PassedOn } from '../relay.js';
import { usedText } from '../settings.js';
import { uploadName } from './send.js';

export const SPEC = { flags: [...HOW_OPTIONS.flags, 'lan', 'no-start', 'quiet'], values: [...HOW_OPTIONS.values, 'printer', 'port'] } as const;

const DEFAULT_PORT = 4875;

/** Addresses of this computer in the home network, for the owner to type into a slicer on another one. */
function ownAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flatMap((list) => list ?? [])
    .filter((one) => one.family === 'IPv4' && !one.internal)
    .map((one) => one.address);
}

/** The one plate a printer gets: the slicer names it for a package with several. */
function plateOf(file: PrintFile, wanted: string | undefined): string | undefined {
  if (file.kind === 'gcode') return undefined;
  if (file.plates.length === 1) return String(plateNumber(file.plates[0] as PrintFile['plates'][number]) ?? 1);
  if (wanted === undefined) throw new RefusedError(`It has ${file.plates.length} plates and the slicer did not say which one. Send one plate at a time.`);
  return wanted;
}

export async function relayCommand(argv: readonly string[]): Promise<number> {
  const args = parseArgs(withPrinter(argv), SPEC);
  if (args.positionals.length > 0) throw new UsageError('hush relay takes no file: hush relay --printer <address>');
  const address = args.values.get('printer');
  if (address === undefined) throw new UsageError('hush relay needs the printer to pass files on to: --printer 192.168.1.50, or look for it once and keep it with "hush find".');
  const base = printerUrl(address);
  const portText = args.values.get('port');
  const port = portText === undefined ? DEFAULT_PORT : Number(portText);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new UsageError(`--port "${portText}" is not a port number between 1 and 65535.`);
  const lan = args.flags.has('lan');
  const silent = args.flags.has('quiet');
  const say = (text: string): void => void (silent || process.stdout.write(`${text}\n`));
  // A mistake in the options is found now, not when the first file comes.
  const usual = jobFrom(args, Date.now());
  const hours = args.values.get('quiet-hours') ?? usual.fromSettings['quiet-hours'];

  const passOn = async ({ fileName, folder, bytes, plate }: Incoming): Promise<PassedOn> => {
    let file: PrintFile;
    try {
      file = openPrintFile(bytes, fileName);
    } catch (error) {
      throw new RefusedError(error instanceof Error ? error.message : String(error));
    }
    const chosen = plateOf(file, plate);
    const { outcomes } = quiet({ bytes, file }, chosen, jobFrom(args, Date.now()), false);
    const outcome = outcomes[0] as (typeof outcomes)[number];
    const named: PrintFile = outcome.changed ? { ...file, fileName: basename(quietPath(fileName, file.kind)) } : file;
    const sent = await uploadGcode(base, uploadName(named, { name: outcome.name, gcode: outcome.output }), outcome.output, folder);
    const { report } = outcome;
    const cost = outcome.changed
      ? `${duration(report.after.time)}, ${duration(report.timeAddedSeconds)} ${report.timeAddedSeconds < 0 ? 'shorter' : 'longer'} (${report.timeAddedSeconds < 0 ? '-' : '+'}${percent(report.timeAddedPercent)})`
      : 'nothing to change, so it is as sliced';
    return { path: sent.path, bytes: sent.bytes, summary: `${fileName}: ${cost}. On the printer as ${sent.path}.` };
  };

  const server = relayServer({
    printer: shownUrl(base),
    how: `Files from the slicer are made quiet on their way, ${typeof usual.options.level === 'string' ? `at level ${usual.options.level}` : 'at your own limits'}${hours === undefined || hours === 'off' ? '' : `, in the hours ${hours}`}.`,
    greet: () => greet(base),
    passOn,
    start: args.flags.has('no-start') ? null : (path) => startPrint(base, path),
    say: (line) => say(`${clock(Date.now(), Date.now(), -new Date().getTimezoneOffset())}  ${line}`),
  });

  return new Promise<number>((resolve, reject) => {
    server.on('error', (error: NodeJS.ErrnoException) => {
      reject(
        error.code === 'EADDRINUSE'
          ? new RefusedError(`Port ${port} is already in use on this computer. Choose another: hush relay --port ${port + 1}`)
          : new RefusedError(`The relay could not be opened on port ${port}: ${error.message}`),
      );
    });
    server.listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => {
      const open = (server.address() as AddressInfo).port;
      const hosts = lan ? ['127.0.0.1', ...ownAddresses()] : ['127.0.0.1'];
      say(`Hush relay for the printer at ${shownUrl(base)}. Files sent to it are made quiet and passed on.`);
      say(`In OrcaSlicer, open the printer's connection settings: Host Type "Octo/Klipper", Hostname ${hosts.map((host) => `http://${host}:${open}`).join(' or ')}, no API key.`);
      say('Its Device tab then shows the printer and the quiet mode switch.');
      say("Snapmaker Orca does not send U1 prints to such an address: use \"hush watch\" there.");
      if (lan) say('It is open to your whole network: anyone on it can send files to the printer through this computer, and switch its quiet mode.');
      for (const line of usedText(usual)) say(line);
      say('Press Ctrl+C to stop.');
      // The printer may be off now and on when the first file comes.
      greet(base).catch((error: unknown) => say(`Note: ${error instanceof Error ? error.message : String(error)}`));
    });
    process.once('SIGINT', () => {
      server.close(() => resolve(EXIT.ok));
      server.closeAllConnections();
    });
  });
}
