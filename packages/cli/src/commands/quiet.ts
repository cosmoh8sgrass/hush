import { basename, resolve } from 'node:path';
import { encodePlan } from '@u1-hush/acoustics';
import { hush, HushError, HUSH_VERSION, planTimeline, savePrintFile } from '@u1-hush/core';
import type { HushOptions, HushReport, Plate, PrintFile, QuietWindow } from '@u1-hush/core';
import { parseArgs } from '../args.js';
import type { ParsedArgs } from '../args.js';
import { EXIT, RefusedError, UsageError } from '../errors.js';
import { choosePlates, openInput, quietPath, writeOutput } from '../files.js';
import { printerUrl } from '../moonraker.js';
import { LIMIT_OPTIONS, levelFrom } from '../limits.js';
import { progressLine } from '../progress.js';
import { terminalQr } from '../qr.js';
import { reportText } from '../report.js';
import type { PlateReport } from '../report.js';
import { meterLink } from '../site.js';
import { parseLength, parseQuietHours, parseWhen } from '../time.js';
import { plateToSend, sendPlate, sentText } from './send.js';
import type { SentFile } from './send.js';

const SPEC = {
  flags: ['protect-surface', 'no-protect-surface', 'keep-aux-fan', 'keep-cover-fan', 'light-off', 'ab', 'in-place', 'force', 'json', 'quiet'],
  values: ['level', ...Object.keys(LIMIT_OPTIONS), 'quiet-hours', 'start', 'finish-by', 'add-at-most', 'plate', 'output', 'send'],
  short: { o: 'output' },
} as const;

interface Plan {
  options: HushOptions;
  quietHours: QuietWindow[] | null;
  startIsNow: boolean;
}

/** Turn the command line into engine options. Every mistake here is a usage error, found before the file is read. */
function plan(args: ParsedArgs, now: number): Plan {
  const level = levelFrom(args);
  const ab = args.flags.has('ab');
  const hoursText = args.values.get('quiet-hours');
  const finishText = args.values.get('finish-by');
  const mostText = args.values.get('add-at-most');
  if (ab && (hoursText !== undefined || finishText !== undefined || mostText !== undefined)) {
    throw new UsageError('--ab makes a test print that switches between normal and quiet blocks. It cannot be combined with --quiet-hours, --finish-by or --add-at-most.');
  }
  if (finishText !== undefined && mostText !== undefined) throw new UsageError('Use either --finish-by or --add-at-most, not both.');
  if (args.flags.has('protect-surface') && args.flags.has('no-protect-surface')) {
    throw new UsageError('Use either --protect-surface or --no-protect-surface, not both.');
  }

  const startText = args.values.get('start');
  const startAt = startText === undefined ? now : parseWhen(startText, now, '--start');
  const options: HushOptions = { level, startAt };

  const quietHours = hoursText === undefined ? null : parseQuietHours(hoursText);
  if (quietHours !== null) options.quietHours = quietHours;
  if (finishText !== undefined) {
    const finishBy = parseWhen(finishText, startAt, '--finish-by');
    if (finishBy <= startAt) throw new UsageError('--finish-by is not after the start of the print.');
    options.finishBy = finishBy;
  }
  if (mostText !== undefined) options.addAtMost = parseLength(mostText, '--add-at-most');
  if (args.flags.has('light-off')) options.lightOff = true;
  // Left out unless asked for, so the engine's own default applies.
  if (args.flags.has('protect-surface')) options.protectSurface = true;
  if (args.flags.has('no-protect-surface')) options.protectSurface = false;
  if (args.flags.has('keep-aux-fan')) options.limitAuxFan = false;
  if (args.flags.has('keep-cover-fan')) options.limitCoverFan = false;
  if (args.flags.has('force')) options.force = true;
  if (ab) options.abTest = true;
  return { options, quietHours, startIsNow: startText === undefined };
}

interface PlateOutcome extends PlateReport {
  output: Uint8Array;
  /** Text of the plan for the noise meter, and the link that opens the meter with it. */
  planCode: string;
  meterLink: string;
}

function same(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && Buffer.compare(a, b) === 0;
}

function quietPlate(file: PrintFile, plate: Plate, options: HushOptions, showProgress: boolean, label: string): PlateOutcome {
  const progress = progressLine(showProgress);
  let report: HushReport;
  let output: Uint8Array;
  try {
    ({ report, output } = hush(plate.gcode, { ...options, onProgress: (fraction, stage) => progress.update(fraction, stage + label) }));
  } catch (error) {
    if (error instanceof HushError) {
      // The engine's sentence names no flag: it serves the web page too.
      const hint = error.code === 'not-u1' ? ' Add --force to process it anyway.' : '';
      throw new RefusedError(`${file.fileName}: ${error.message}${hint}`);
    }
    throw error;
  } finally {
    progress.clear();
  }
  const planCode = encodePlan(planTimeline(report));
  return { name: plate.name, report, changed: !same(output, plate.gcode), output, planCode, meterLink: meterLink(planCode) };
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
  const quiet = args.flags.has('quiet');
  const sendTo = args.values.get('send');
  if (sendTo !== undefined) printerUrl(sendTo);
  const { options, quietHours, startIsNow } = plan(args, Date.now());

  const input = openInput(inputPath);
  const chosen = choosePlates(input.file, args.values.get('plate'));
  const sendPlateOf = sendTo === undefined ? null : plateToSend(input.file, args.values.get('plate'));

  const outcomes = chosen.map((plate) =>
    quietPlate(input.file, plate, options, !json && !quiet, chosen.length > 1 ? ` (${plate.name})` : ''),
  );
  const changed = outcomes.some((outcome) => outcome.changed);

  // A file with nothing changed is not a quiet file, so none is written under a name that says it is.
  let target: string | null = null;
  if (changed) {
    const replaced = new Map<string, Uint8Array>();
    // Written into a package's slice info so the printer's screen shows the new time, not the slicer's.
    const predictedSeconds = new Map<string, number>();
    for (const outcome of outcomes) {
      if (!outcome.changed) continue;
      replaced.set(outcome.name, outcome.output);
      predictedSeconds.set(outcome.name, outcome.report.after.time);
    }
    target = inPlace ? input.path : (explicit ?? quietPath(input.path, input.file.kind));
    writeOutput(target, savePrintFile(input.bytes, input.file, replaced, { predictedSeconds }));
  }

  // The file on the printer is the one this run settled on, quiet or not: the owner asked for it to be there.
  let sent: SentFile | null = null;
  if (sendTo !== undefined && sendPlateOf !== null) {
    const outcome = outcomes.find((o) => o.name === sendPlateOf.name);
    const gcode = outcome?.changed === true ? outcome.output : sendPlateOf.gcode;
    const named: PrintFile = { ...input.file, fileName: basename(target ?? input.path) };
    sent = await sendPlate(sendTo, named, { name: sendPlateOf.name, gcode });
  }

  if (json) {
    const result = {
      hush: HUSH_VERSION,
      command: 'quiet',
      input: input.path,
      kind: input.file.kind,
      output: target,
      inPlace,
      changed,
      plates: outcomes.map((outcome) => ({
        name: outcome.name,
        changed: outcome.changed,
        planCode: outcome.planCode,
        meterLink: outcome.meterLink,
        report: outcome.report,
      })),
      sent,
    };
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return EXIT.ok;
  }
  if (quiet) return EXIT.ok;

  const lines: string[] = [];
  if (target === null) {
    lines.push(`Nothing needed changing in ${basename(input.path)}, so ${inPlace ? 'the file was left as it is' : 'no new file was written'}.`);
  } else if (inPlace) {
    lines.push(`Changed ${target} in place.`);
  } else {
    lines.push(`Wrote ${target}`);
  }
  lines.push(...reportText({ plates: outcomes, showPlateNames: outcomes.length > 1, quietHours, startIsNow }));

  if (args.flags.has('ab')) {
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
  if (target !== null) lines.push(`To get the sliced file back: hush undo ${target}`);
  if (sent !== null) lines.push(...sentText(sent));
  process.stdout.write(`${lines.join('\n')}\n`);
  return EXIT.ok;
}
