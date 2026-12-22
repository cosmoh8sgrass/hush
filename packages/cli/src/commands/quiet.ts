import { basename, resolve } from 'node:path';
import { HUSH_VERSION } from '@u1-hush/core';
import type { PrintFile } from '@u1-hush/core';
import { parseArgs } from '../args.js';
import { EXIT, UsageError } from '../errors.js';
import { openInput, quietPath, writeOutput } from '../files.js';
import { HOW_OPTIONS, jobFrom, quiet } from '../job.js';
import type { Job, PlateOutcome } from '../job.js';
import { printerUrl } from '../moonraker.js';
import { terminalQr } from '../qr.js';
import { reportText } from '../report.js';
import { printerFrom, usedText } from '../settings.js';
import { plateToSend, sendPlate, sentText } from './send.js';
import type { SentFile } from './send.js';

const SPEC = {
  flags: [...HOW_OPTIONS.flags, 'ab', 'in-place', 'to-printer', 'json', 'quiet'],
  values: [...HOW_OPTIONS.values, 'plate', 'output', 'send'],
  short: { o: 'output' },
} as const;

/** One file's run, with everything the report needs. */
interface Done {
  input: string;
  kind: PrintFile['kind'];
  /** Where the quiet file is, or null when nothing needed changing. */
  output: string | null;
  outcomes: PlateOutcome[];
  sent: SentFile | null;
}

interface How {
  job: Job;
  inPlace: boolean;
  explicit: string | undefined;
  plate: string | undefined;
  sendTo: string | undefined;
  showProgress: boolean;
}

async function quietOne(path: string, how: How): Promise<Done> {
  const input = openInput(path);
  const sendPlateOf = how.sendTo === undefined ? null : plateToSend(input.file, how.plate);
  const { outcomes, bytes } = quiet(input, how.plate, how.job, how.showProgress);

  // A file with nothing changed is not a quiet file, so none is written under a name that says it is.
  let target: string | null = null;
  if (bytes !== null) {
    target = how.inPlace ? input.path : (how.explicit ?? quietPath(input.path, input.file.kind));
    writeOutput(target, bytes);
  }

  // The file on the printer is the one this run settled on, quiet or not: the owner asked for it to be there.
  let sent: SentFile | null = null;
  if (how.sendTo !== undefined && sendPlateOf !== null) {
    const outcome = outcomes.find((o) => o.name === sendPlateOf.name);
    const gcode = outcome?.changed === true ? outcome.output : sendPlateOf.gcode;
    const named: PrintFile = { ...input.file, fileName: basename(target ?? input.path) };
    sent = await sendPlate(how.sendTo, named, { name: sendPlateOf.name, gcode });
  }
  return { input: input.path, kind: input.file.kind, output: target, outcomes, sent };
}

/** One file's part of the `--json` document. */
function resultOf(done: Done, inPlace: boolean): Record<string, unknown> {
  return {
    input: done.input,
    kind: done.kind,
    output: done.output,
    inPlace,
    changed: done.output !== null,
    plates: done.outcomes.map(({ name, changed, planCode, meterLink, report }) => ({ name, changed, planCode, meterLink, report })),
    sent: done.sent,
  };
}

function reportOf(done: Done, how: How): string[] {
  const { outcomes, output, sent } = done;
  const lines: string[] = [];
  if (output === null) {
    lines.push(`Nothing needed changing in ${basename(done.input)}, so ${how.inPlace ? 'the file was left as it is' : 'no new file was written'}.`);
  } else if (how.inPlace) {
    lines.push(`Changed ${output} in place.`);
  } else {
    lines.push(`Wrote ${output}`);
  }
  lines.push(...reportText({ plates: outcomes, showPlateNames: outcomes.length > 1, quietHours: how.job.quietHours, startIsNow: how.job.startIsNow }));
  lines.push(...usedText(how.job.fromSettings));

  if (how.job.options.abTest === true) {
    for (const outcome of outcomes) {
      if (!outcome.changed) continue;
      lines.push(`Measure it with a phone${outcomes.length > 1 ? ` (${outcome.name})` : ''}: open this link, or scan the code, start the meter, then start the print, and tap once when the first layer starts.`);
      lines.push(outcome.meterLink);
      // Colour codes in a pipe or a log file are noise, and nobody scans a log.
      if (process.stdout.isTTY === true) {
        lines.push(terminalQr(outcome.meterLink) ?? 'This plan is too long for a QR code. Use the link.');
      }
    }
  }
  if (output !== null) lines.push(`To get the sliced file back: hush undo ${output}`);
  if (sent !== null) lines.push(...sentText(sent));
  return lines;
}

export async function quietCommand(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv, SPEC);
  if (args.positionals.length === 0) throw new UsageError('Give Hush a file: hush <file.gcode or file.gcode.3mf>');
  if (args.positionals.length > 1) {
    throw new UsageError(`Hush takes one file at a time, and got ${args.positionals.length}: ${args.positionals.join(', ')}`);
  }
  const inPlace = args.flags.has('in-place');
  const explicit = args.values.get('output');
  if (inPlace && explicit !== undefined) throw new UsageError('Use either --in-place or -o, not both.');
  const inputPath = args.positionals[0] as string;
  if (explicit !== undefined && resolve(explicit) === resolve(inputPath)) {
    throw new UsageError('The output path is the input file. Use --in-place to replace it.');
  }
  const json = args.flags.has('json');
  const silent = args.flags.has('quiet');
  const sendTo = sendAddress(args.values.get('send'), args.flags.has('to-printer'));
  const how: How = { job: jobFrom(args, Date.now()), inPlace, explicit, plate: args.values.get('plate'), sendTo, showProgress: !json && !silent };

  const done = await quietOne(inputPath, how);
  if (json) {
    process.stdout.write(`${JSON.stringify({ hush: HUSH_VERSION, command: 'quiet', settings: how.job.fromSettings, ...resultOf(done, inPlace) }, null, 2)}\n`);
  } else if (!silent) {
    process.stdout.write(`${reportOf(done, how).join('\n')}\n`);
  }
  return EXIT.ok;
}

/** Where the result is uploaded to: the address typed after `--send`, or the printer in the settings. */
export function sendAddress(typed: string | undefined, toPrinter: boolean): string | undefined {
  if (typed !== undefined && toPrinter) throw new UsageError('Use either --send <address> or --to-printer, not both.');
  const address = toPrinter ? printerFrom(undefined) : typed;
  if (toPrinter && address === undefined) {
    throw new UsageError('--to-printer sends to the printer in your settings, and there is none yet. Set it with: hush config printer <address>');
  }
  if (address !== undefined) printerUrl(address);
  return address;
}
