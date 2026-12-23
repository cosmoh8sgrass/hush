import { HUSH_VERSION, isHushed, openPrintFile } from '@u1-hush/core';
import { PrinterError, downloadPrint, folderForCopy, madeByHush, onUsbStick, printFacts, printFiles, printerBase, uploadGcode } from '@u1-hush/printer';
import type { PrintOnPrinter } from '@u1-hush/printer';
import { parseArgs } from '../args.js';
import type { ParsedArgs } from '../args.js';
import { EXIT, RefusedError, UsageError } from '../errors.js';
import { quietPath } from '../files.js';
import { clock, duration, table } from '../format.js';
import { HOW_OPTIONS, jobFrom, quiet } from '../job.js';
import { stepLine } from '../progress.js';
import { reportText } from '../report.js';
import { usedJson, usedText } from '../settings.js';

/** `hush printer`: the prints that are on the printer already, and a quiet copy of one of them. */

export const SPEC = { flags: [...HOW_OPTIONS.flags, 'all', 'json', 'quiet'], values: [...HOW_OPTIONS.values, 'printer'] } as const;

/** What `hush printer files` lists without --all. Each takes two small questions to the printer. */
const NEWEST = 20;
const AT_ONCE = 5;

/** Ask about every item, a few at a time: the printer's own computer is a small one. */
export async function inTurns<T, R>(items: readonly T[], ask: (item: T) => Promise<R>): Promise<R[]> {
  const answers: R[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    for (let i = next++; i < items.length; i = next++) answers[i] = await ask(items[i] as T);
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, worker));
  return answers;
}

/** Run something that talks to the printer, and turn what it could not do into one plain sentence. */
export async function withPrinterErrors<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof PrinterError) throw new RefusedError(error.message);
    throw error;
  }
}

export function baseOf(args: ParsedArgs, command: string): string {
  const address = args.values.get('printer');
  if (address === undefined) throw new UsageError(`${command} needs the printer's address: --printer 192.168.1.50. Look for it once and keep it: hush find`);
  const found = printerBase(address);
  if (!found.ok) throw new UsageError(found.error);
  return found.base;
}

async function showFiles(base: string, args: ParsedArgs): Promise<void> {
  const files = await printFiles(base);
  const shown = args.flags.has('all') ? files : files.slice(0, NEWEST);
  const rows = await inTurns(shown, async (file) => ({ ...file, ...(await printFacts(base, file.path)), hush: await madeByHush(base, file.path) }));
  if (args.flags.has('json')) {
    process.stdout.write(`${JSON.stringify({ hush: HUSH_VERSION, command: 'printer files', printer: base, files: rows, more: files.length - shown.length }, null, 2)}\n`);
    return;
  }
  if (rows.length === 0) {
    process.stdout.write('There are no prints on the printer.\n');
    return;
  }
  const now = Date.now();
  const offset = -new Date(now).getTimezoneOffset();
  const lines = table(
    [['File', 'Its own estimate', 'Put there', 'Quiet'], ...rows.map(({ path, seconds, modified, hush }) => [path, seconds === null ? '' : duration(seconds), clock(modified, now, offset), hush ? 'yes, by Hush' : ''])],
    [1],
  );
  if (shown.length < files.length) lines.push('', `${files.length - shown.length} older ones are not shown. All of them: hush printer files --all`);
  lines.push('', 'Make a quiet copy of one: hush printer quiet <file>');
  process.stdout.write(`${lines.join('\n')}\n`);
}

/** The file the owner means: its path, its name, or a part of the name that only one file has. */
export function chooseFile(files: readonly PrintOnPrinter[], typed: string): PrintOnPrinter {
  const wanted = typed.toLowerCase();
  const sliced = files.filter(({ path }) => !/_hush\.\w+$/i.test(path));
  const tries: Array<(file: PrintOnPrinter) => boolean> = [
    ({ path }) => path === typed,
    ({ path }) => path.toLowerCase() === wanted,
    ({ name }) => name.toLowerCase() === wanted,
    ({ name }) => name.toLowerCase().replace(/\.\w+$/, '') === wanted,
  ];
  for (const fits of tries) {
    const [first, second] = files.filter(fits);
    if (first !== undefined && second === undefined) return first;
  }
  const near = sliced.filter(({ path }) => path.toLowerCase().includes(wanted));
  if (near.length === 1) return near[0] as PrintOnPrinter;
  if (near.length === 0) throw new RefusedError(`There is no print called "${typed}" on the printer. "hush printer files" lists them.`);
  throw new RefusedError(`"${typed}" fits ${near.length} prints: ${near.slice(0, 5).map(({ path }) => path).join(', ')}${near.length > 5 ? ' and more' : ''}. Write more of the name.`);
}

async function quietCopy(base: string, typed: string, args: ParsedArgs): Promise<void> {
  // A mistake in the options is found before anything is downloaded.
  const job = jobFrom(args, Date.now());
  const json = args.flags.has('json');
  const loud = !json && !args.flags.has('quiet');
  const file = chooseFile(await printFiles(base), typed);
  const step = stepLine(loud);
  const bytes = await downloadPrint(base, file.path, (share) => step.update(`Fetching ${file.name}, ${Math.round(share * 100)} %`)).finally(() => step.clear());
  if (isHushed(bytes)) throw new RefusedError(`${file.path} is quiet already. For another level, name the sliced file it was made from.`);
  let print;
  try {
    print = openPrintFile(bytes, file.name);
  } catch (error) {
    throw new RefusedError(error instanceof Error ? error.message : String(error));
  }
  const { outcomes, bytes: made } = quiet({ bytes, file: print }, undefined, job, loud);
  let path: string | null = null;
  if (made !== null) {
    step.update('Putting the quiet copy on the printer');
    path = await uploadGcode(base, new Blob([made.slice()]), quietPath(file.name, print.kind), folderForCopy(file)).finally(() => step.clear());
  }
  if (json) {
    const plates = outcomes.map(({ changed, report }) => ({ changed, report }));
    process.stdout.write(`${JSON.stringify({ hush: HUSH_VERSION, command: 'printer quiet', printer: base, input: file.path, output: path, changed: path !== null, waitSeconds: job.wait?.seconds ?? 0, ...usedJson(job), plates }, null, 2)}\n`);
  } else if (loud) {
    const lines = [
      path === null ? `Nothing needed changing in ${file.path}, so there is no quiet copy.` : `On the printer as ${path}${onUsbStick(file) ? ', not on the USB stick' : ', next to the sliced file'}.`,
      ...reportText({ plates: outcomes, showPlateNames: false, quietHours: job.quietHours, startIsNow: job.startIsNow, wait: job.wait }),
      ...usedText(job),
      ...(path === null ? [] : ["Start it on the printer's touchscreen. Hush does not start prints: a print started over the network does not get the U1's automatic filament-to-toolhead mapping."]),
    ];
    process.stdout.write(`${lines.join('\n')}\n`);
  }
}

export async function printerCommand(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv, SPEC);
  const [word, ...rest] = args.positionals;
  if (word === 'files') {
    if (rest.length > 0) throw new UsageError(`hush printer files takes no name. For a quiet copy: hush printer quiet ${rest[0]}`);
    const base = baseOf(args, 'hush printer files');
    await withPrinterErrors(() => showFiles(base, args));
    return EXIT.ok;
  }
  if (word === 'quiet') {
    if (rest.length !== 1) throw new UsageError('hush printer quiet takes the name of one print: hush printer quiet lamp.gcode. "hush printer files" lists them.');
    const base = baseOf(args, 'hush printer quiet');
    await withPrinterErrors(() => quietCopy(base, rest[0] as string, args));
    return EXIT.ok;
  }
  throw new UsageError(`${word === undefined ? 'Say what to do' : `"${word}" is not something hush printer does`}: hush printer files, or hush printer quiet <file>.`);
}
