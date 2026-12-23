import { existsSync, mkdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { HUSH_VERSION } from '@u1-hush/core';
import type { PrintFile } from '@u1-hush/core';
import { parseArgs } from '../args.js';
import { EXIT, RefusedError, UsageError, reasonFor } from '../errors.js';
import { isFolder, openInput, openPiped, quietPath, writeOutput, writePiped } from '../files.js';
import type { Opened } from '../files.js';
import { clock, duration, percent, table } from '../format.js';
import { expandInputs } from '../inputs.js';
import type { Inputs } from '../inputs.js';
import { HOW_OPTIONS, jobFrom, quiet } from '../job.js';
import type { Job, PlateOutcome } from '../job.js';
import { printerUrl } from '../moonraker.js';
import { addressOf, usualPrinter } from '../printers.js';
import { terminalQr } from '../qr.js';
import { reportPage } from '../report-page.js';
import { reportText, WAIT_NOTE } from '../report.js';
import { readSettings, usedJson, usedText } from '../settings.js';
import { plateToSend, sendPlate, sentText } from './send.js';
import type { SentFile } from './send.js';
import { pathToType } from '../self.js';
import { printError, printOut } from '../terminal.js';

export const SPEC = {
  flags: [...HOW_OPTIONS.flags, 'ab', 'ab-levels', 'in-place', 'to-printer', 'json', 'quiet'],
  values: [...HOW_OPTIONS.values, 'plate', 'output', 'send', 'report'],
  short: { o: 'output' },
} as const;

/** One file's run, with everything the report needs. */
export interface Done {
  input: string;
  kind: PrintFile['kind'];
  /** Where the quiet file is, or null when nothing needed changing. */
  output: string | null;
  outcomes: PlateOutcome[];
  sent: SentFile | null;
}

export interface How {
  job: Job;
  inPlace: boolean;
  explicit: string | undefined;
  plate: string | undefined;
  sendTo: string | undefined;
  showProgress: boolean;
  /** Where the report page goes, if one is asked for. */
  page?: string | undefined;
}

/** Make one file quiet and put the result where it belongs. `write` is how it gets onto the disk. */
export async function quietOne(input: Opened, how: How, write: (path: string, bytes: Uint8Array) => void = writeOutput): Promise<Done> {
  const sendPlateOf = how.sendTo === undefined ? null : plateToSend(input.file, how.plate);
  const { outcomes, bytes } = quiet(input, how.plate, how.job, how.showProgress);

  // A file with nothing changed is not a quiet file, so none is written under a name that says it is.
  let target: string | null = null;
  if (bytes !== null) {
    target = how.inPlace ? input.path : (how.explicit ?? quietPath(input.path, input.file.kind));
    write(target, bytes);
  }

  // The file on the printer is the one this run settled on, quiet or not: the owner asked for it to be there.
  let sent: SentFile | null = null;
  if (how.sendTo !== undefined && sendPlateOf !== null) {
    const outcome = outcomes.find((o) => o.name === sendPlateOf.name);
    const gcode = outcome?.changed === true ? outcome.output : sendPlateOf.gcode;
    const named: PrintFile = { ...input.file, fileName: basename(target ?? input.path) };
    try {
      sent = await sendPlate(how.sendTo, named, { name: sendPlateOf.name, gcode });
    } catch (error) {
      if (target === null || !(error instanceof RefusedError)) throw error;
      throw new RefusedError(`${basename(target)} is ready on this computer, but it is not on the printer. ${error.message}`);
    }
  }
  return { input: input.path, kind: input.file.kind, output: target, outcomes, sent };
}

/** One file's part of the `--json` document. */
export function resultOf(done: Done, { inPlace, job }: Pick<How, 'inPlace' | 'job'>): Record<string, unknown> {
  return {
    input: done.input,
    kind: done.kind,
    output: done.output,
    inPlace,
    changed: done.output !== null,
    waitSeconds: job.wait?.seconds ?? 0,
    plates: done.outcomes.map(({ name, changed, planCode, meterLink, joltSources, advice, report }) => ({ name, changed, planCode, meterLink, joltSources, advice, report })),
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
  lines.push(...reportText({ plates: outcomes, showPlateNames: outcomes.length > 1, quietHours: how.job.quietHours, startIsNow: how.job.startIsNow, wait: how.job.wait }));
  lines.push(...usedText(how.job));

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
  if (output !== null) lines.push(`To get the sliced file back: hush undo ${pathToType(output)}`);
  if (sent !== null) lines.push(...sentText(sent));
  return lines;
}

/** What went wrong with one file of a group. */
export interface Failed {
  input: string;
  error: string;
}

/** Where the quiet copies of a group go. Two files that would end up as one are found before any work is done. */
function targetsIn(folder: string, paths: readonly string[]): Map<string, string> {
  if (existsSync(folder) && !isFolder(folder)) throw new UsageError(`With several files -o is a folder, and ${folder} is a file.`);
  const targets = new Map<string, string>();
  const taken = new Map<string, string>();
  for (const path of paths) {
    const target = join(folder, basename(quietPath(path, 'gcode')));
    const other = taken.get(target.toLowerCase());
    if (other !== undefined) throw new UsageError(`${other} and ${path} would both be written to ${target}. Process them in two runs.`);
    taken.set(target.toLowerCase(), path);
    targets.set(path, target);
  }
  return targets;
}

/** One line per file, or per plate of a package with several, and one for each file that was refused. */
export function groupTable(results: ReadonlyArray<Done | Failed>): string[] {
  const rows: string[][] = [['File', 'As sliced', 'With Hush', 'Added', 'Finish']];
  const refused: string[] = [];
  for (const result of results) {
    const name = basename(result.input);
    if ('error' in result) {
      rows.push([name, '', '', 'refused', '']);
      refused.push(`  ${result.error.startsWith(name) ? '' : `${name}: `}${result.error}`);
      continue;
    }
    for (const { name: plate, report, changed } of result.outcomes) {
      const offset = report.utcOffsetMinutes;
      rows.push([
        result.outcomes.length > 1 ? `${name}, ${plate}` : name,
        duration(report.before.time),
        duration(report.after.time),
        changed ? `${duration(report.timeAddedSeconds)} (${report.timeAddedSeconds < 0 ? '-' : '+'}${percent(report.timeAddedPercent)})` : 'not changed',
        clock(report.after.finishAt, report.startAt, offset),
      ]);
    }
  }
  return [...table(rows, [1, 2, 3]), ...(refused.length === 0 ? [] : ['', refused.length === 1 ? 'Refused:' : `Refused, ${refused.length} files:`, ...refused])];
}

/** Write the page of `--report` and return the line that says so. */
function writePage(results: ReadonlyArray<Done | Failed>, how: How): string[] {
  if (how.page === undefined) return [];
  writeOutput(how.page, new TextEncoder().encode(reportPage(results, how.job)));
  return [`Report page: ${how.page}`];
}

async function quietGroup({ paths, skipped }: Inputs, how: How, json: boolean, silent: boolean): Promise<number> {
  if (how.plate !== undefined) throw new UsageError('--plate picks a plate of one package. Give one file with it.');
  if (how.job.options.abTest === true) throw new UsageError('--ab and --ab-levels make one test print to measure with a phone. Give one file with them.');
  const targets = how.explicit === undefined ? null : targetsIn(how.explicit, paths);
  if (how.explicit !== undefined) {
    try {
      mkdirSync(how.explicit, { recursive: true });
    } catch (error) {
      throw new RefusedError(`The folder ${how.explicit} cannot be made: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const results: Array<Done | Failed> = [];
  for (const [i, path] of paths.entries()) {
    if (how.showProgress && process.stderr.isTTY === true) printError(`${i + 1} of ${paths.length}: ${basename(path)}\n`);
    try {
      results.push(await quietOne(openInput(path), { ...how, explicit: targets?.get(path) }));
    } catch (error) {
      results.push({ input: path, error: reasonFor(error) });
    }
  }

  const page = writePage(results, how);
  const refused = results.filter((result) => 'error' in result).length;
  const code = refused > 0 ? EXIT.refused : EXIT.ok;
  if (json) {
    const files = results.map((result) => ('error' in result ? result : resultOf(result, how)));
    printOut(`${JSON.stringify({ hush: HUSH_VERSION, command: 'quiet', ...usedJson(how.job), files, refused, skipped }, null, 2)}\n`);
    return code;
  }
  if (silent) {
    for (const result of results) if ('error' in result) printError(`hush: ${basename(result.input)}: ${result.error}\n`);
    return code;
  }
  const written = results.filter((result) => !('error' in result) && result.output !== null).length;
  const unchanged = results.length - refused - written;
  const counts = [
    how.inPlace ? `${written} changed in place` : `${written} written${how.explicit === undefined ? ' next to the sliced files' : ` to ${how.explicit}`}`,
    ...(unchanged > 0 ? [`${unchanged} needed no change`] : []),
    ...(refused > 0 ? [`${refused} refused`] : []),
  ];
  const start = how.job.options.startAt as number;
  const offset = -new Date(start).getTimezoneOffset();
  const lines = [
    ...groupTable(results),
    '',
    `${results.length === 1 ? '1 file' : `${results.length} files`}: ${counts.join(', ')}. Finish is for each print starting at ${clock(start, start, offset)}${how.job.startIsNow && how.job.wait === null ? ' (now)' : ''}.`,
    ...(how.job.wait === null ? [] : [`Each waits ${duration(how.job.wait.seconds)} after you press start on the printer. ${WAIT_NOTE}`]),
  ];
  if (how.sendTo !== undefined) {
    const sent = results.filter((result) => !('error' in result) && result.sent !== null).length;
    lines.push(`Uploaded ${sent} to the printer. Start each on its touchscreen.`);
  }
  if (skipped.length > 0) lines.push(`Left out, because Hush made ${skipped.length === 1 ? 'it' : 'them'}: ${skipped.map((path) => basename(path)).join(', ')}.`);
  lines.push(...usedText(how.job), ...page);
  printOut(`${lines.join('\n')}\n`);
  return code;
}

/**
 * `hush - < in.gcode > out.gcode`. The standard output is the print and nothing else, so every
 * word goes to the standard error. Whoever reads the pipe needs a print in any case, so one with
 * nothing to change is passed on as it came.
 */
async function quietPiped(words: readonly string[], how: How, json: boolean, silent: boolean): Promise<number> {
  if (words.length > 1) throw new UsageError('A pipe carries one print: hush - < in.gcode > out.gcode');
  if (how.inPlace) throw new UsageError('--in-place changes a file, and a pipe has none.');
  const input = words[0] === '-' ? await openPiped() : openInput(words[0] as string);
  const sendPlateOf = how.sendTo === undefined ? null : plateToSend(input.file, how.plate);
  if (sendPlateOf !== null && input.path === '-') throw new UsageError('A piped print has no name to upload it under. Write it to a file and use hush send.');
  const { outcomes, bytes } = quiet(input, how.plate, how.job, how.showProgress);
  const piped = how.explicit === undefined || how.explicit === '-';
  const result = bytes ?? input.bytes;
  if (piped) await writePiped(result);
  else writeOutput(how.explicit as string, result);

  const done: Done = { input: input.path, kind: input.file.kind, output: piped ? '-' : (how.explicit as string), outcomes, sent: null };
  const page = writePage([done], how);
  const say = (text: string): void => void (piped ? process.stderr : process.stdout).write(`${text}\n`);
  if (json) say(JSON.stringify({ hush: HUSH_VERSION, command: 'quiet', ...usedJson(how.job), ...resultOf(done, { ...how, inPlace: false }), changed: bytes !== null }, null, 2));
  else if (!silent) {
    const [head, ...rest] = reportOf(done, how).filter((line) => !line.startsWith('To get the sliced file back'));
    say([bytes === null ? 'Nothing needed changing. The print was passed on as it came.' : piped ? 'The quiet print went to the standard output.' : head, ...rest, ...page].join('\n'));
  }
  return EXIT.ok;
}

/** Found before any work is done: a page over the print itself, or a name that would open as text. */
function pagePath(path: string | undefined, inputs: readonly string[]): string | undefined {
  if (path === undefined) return undefined;
  if (inputs.some((input) => resolve(input) === resolve(path))) throw new UsageError('The report page would replace the print. Give it a name of its own: --report report.html');
  if (!/\.html?$/i.test(path)) throw new UsageError(`--report "${path}" is a web page, so its name has to end in .html.`);
  return path;
}

/** `-o` naming a folder puts the quiet copy into it. */
function outputPath(explicit: string | undefined, input: string): string | undefined {
  if (explicit === undefined || !isFolder(explicit)) return explicit;
  return join(explicit, basename(quietPath(input, 'gcode')));
}

export async function quietCommand(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv, SPEC);
  if (args.positionals.length === 0) throw new UsageError('Give Hush a file, a folder or a wildcard: hush <file.gcode or file.gcode.3mf>');
  const inPlace = args.flags.has('in-place');
  const explicit = args.values.get('output');
  if (inPlace && explicit !== undefined) throw new UsageError('Use either --in-place or -o, not both.');
  if (explicit !== undefined && args.positionals.some((path) => resolve(explicit) === resolve(path))) {
    throw new UsageError('The output path is the input file. Use --in-place to replace it.');
  }
  const json = args.flags.has('json');
  const silent = args.flags.has('quiet');
  const sendTo = sendAddress(args.values.get('send'), args.flags.has('to-printer'));
  const how: How = { job: jobFrom(args, Date.now()), inPlace, explicit, plate: args.values.get('plate'), sendTo, showProgress: !json && !silent, page: pagePath(args.values.get('report'), args.positionals) };

  if (args.positionals.includes('-') || explicit === '-') return quietPiped(args.positionals, how, json, silent);

  const inputs = expandInputs(args.positionals);
  if (inputs.group) return quietGroup(inputs, how, json, silent);
  const path = inputs.paths[0] as string;
  const done = await quietOne(openInput(path), { ...how, explicit: outputPath(explicit, path) });
  const page = writePage([done], how);
  if (json) {
    printOut(`${JSON.stringify({ hush: HUSH_VERSION, command: 'quiet', ...usedJson(how.job), ...resultOf(done, how) }, null, 2)}\n`);
  } else if (!silent) {
    printOut(`${[...reportOf(done, how), ...page].join('\n')}\n`);
  }
  return EXIT.ok;
}

/** Where the result is uploaded to: the address typed after `--send`, or the printer in the settings. */
export function sendAddress(typed: string | undefined, toPrinter: boolean): string | undefined {
  if (typed !== undefined && toPrinter) throw new UsageError('Use either --send <address> or --to-printer, not both.');
  const address = toPrinter ? usualPrinter(readSettings()) : typed === undefined ? undefined : addressOf(typed);
  if (toPrinter && address === undefined) {
    throw new UsageError('--to-printer sends to the printer in your settings, and there is none yet. Set it with: hush config printer <address>, or look for it with: hush find');
  }
  if (address !== undefined) printerUrl(address);
  return address;
}
