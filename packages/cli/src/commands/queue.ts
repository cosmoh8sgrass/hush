import { basename } from 'node:path';
import { HUSH_VERSION, HushError, HushSession, MOST_QUEUED, bestQueue, queueAsGiven, queueCalendar } from '@u1-hush/core';
import type { QueuedPrint } from '@u1-hush/core';
import type { ParsedArgs } from '../args.js';
import { EXIT, RefusedError, UsageError } from '../errors.js';
import { choosePlates, openInput, plateNumber, splitName, writeWhole } from '../files.js';
import type { Opened } from '../files.js';
import { duration, percent, table } from '../format.js';
import type { Job } from '../job.js';
import { progressLine } from '../progress.js';
import { PREDICTED } from '../report.js';
import { usedJson, usedText } from '../settings.js';
import { startFinder } from '../starts.js';
import { parseLength } from '../time.js';
import { planText, typed, when } from './plan.js';
import { quietOne } from './quiet.js';
import { printOut } from '../terminal.js';

const CHANGE_MINUTES = 15;
/** Orders that end this close together are the same to somebody who has to be there. */
const SAME_SECONDS = 60;

interface Print {
  input: Opened;
  plate: { name: string; gcode: Uint8Array };
  /** What it is called in the table. */
  name: string;
  /** The same without the file's extension. */
  short: string;
}

/** `hush plan <files>`: the order in which several prints are done first, without anyone up at night. */
export async function queueCommand(paths: readonly string[], args: ParsedArgs, job: Job): Promise<number> {
  const { options, quietHours, startIsNow } = job;
  if (args.values.has('finish-by')) throw new UsageError('--finish-by goes with one print. For several, hush plan looks for the order that is done first.');
  const json = args.flags.has('json');
  const make = args.flags.has('make');
  const between = args.values.get('between');
  const calendar = args.values.get('calendar');
  if (calendar !== undefined && !/\.ics$/i.test(calendar)) throw new UsageError(`--calendar "${calendar}" is not the name of a calendar file. It ends in .ics, like prints.ics.`);
  const changeMinutes = between === undefined ? CHANGE_MINUTES : parseLength(between, '--between') / 60;

  const prints: Print[] = paths.map(openInput).flatMap((input) => {
    const plates = choosePlates(input.file, args.values.get('plate'));
    return plates.map((plate) => {
      const which = plates.length > 1 ? `, plate ${plateNumber(plate)}` : '';
      return { input, plate, name: `${basename(input.path)}${which}`, short: `${splitName(basename(input.path), input.file.kind).stem}${which}` };
    });
  });
  if (prints.length > MOST_QUEUED) throw new UsageError(`hush plan puts at most ${MOST_QUEUED} prints in order, and these are ${prints.length}.`);
  const several = prints.find((print, i) => prints[i + 1]?.input === print.input);
  if (make && several) throw new UsageError(`${several.input.file.fileName} has several plates, and each would be made for another start. Make it plate by plate: hush <file> --plate N --start <time> -o <name>.`);

  const progress = progressLine(!json);
  const finders = prints.map(({ input, plate, name }, i) => {
    try {
      const session = new HushSession(plate.gcode);
      session.check(options.force === true);
      const { at, sliced } = startFinder(session, options, (fraction) => progress.update((i + fraction) / prints.length, `Working out the times of ${name}`));
      return { at, sliced };
    } catch (error) {
      progress.clear();
      if (error instanceof HushError) throw new RefusedError(`${name}: ${error.message}${error.code === 'not-u1' ? ' Add --force to plan it anyway.' : ''}`);
      throw error;
    }
  });
  progress.clear();

  const from = options.startAt as number;
  const setting = { from, quietHours: quietHours ?? [], utcOffsetMinutes: -new Date(from).getTimezoneOffset(), changeMinutes };
  const starts = finders.map(({ at }) => at);
  const queue = bestQueue(starts, setting);
  const given = queueAsGiven(starts, setting);
  const finish = (queue.at(-1) as QueuedPrint).finish;
  const sooner = ((given.at(-1) as QueuedPrint).finish - finish) / 1000;

  const made = new Map<number, string | null>();
  if (make) {
    for (const { index, at } of queue) {
      const { input } = prints[index] as Print;
      const own: Job = { ...job, options: { ...options, startAt: at }, startIsNow: false, wait: null };
      const done = await quietOne(input, { job: own, inPlace: false, explicit: undefined, plate: args.values.get('plate'), sendTo: undefined, showProgress: !json });
      made.set(index, done.output);
    }
  }

  if (calendar !== undefined) {
    writeWhole(calendar, new TextEncoder().encode(queueCalendar(queue, ({ index }) => (prints[index] as Print).short, setting, (at) => when(at).slice(4), Date.now())));
  }

  if (json) {
    const shown = queue.map(({ index, ...start }) => ({ input: (prints[index] as Print).input.path, plate: (prints[index] as Print).plate.name, ...start, ...(make ? { output: made.get(index) } : {}) }));
    printOut(`${JSON.stringify({ hush: HUSH_VERSION, command: 'plan', quietHours, changeMinutes, prints: shown, ...(calendar === undefined ? {} : { calendar }), finish, asGiven: (given.at(-1) as QueuedPrint).finish, ...usedJson(job) }, null, 2)}\n`);
    return EXIT.ok;
  }

  const rows = queue.map((print, i) => {
    const quiet = print.quietSeconds === 0 ? 'none' : `${duration(print.quietSeconds)} (${percent((100 * print.quietSeconds) / print.seconds)})`;
    const [pause] = print.nightPauses;
    const notes = [print.loudStart ? 'start routine in quiet hours' : '', pause === undefined ? '' : `pauses for you at ${when(pause)}`];
    return [
      String(i + 1),
      (prints[print.index] as Print).name,
      `${when(print.at)}${i === 0 && startIsNow && print.at === from ? ' (now)' : ''}`,
      when(print.finish),
      duration(print.seconds),
      Math.abs(print.added) < 30 ? '' : `${print.added > 0 ? '+' : '-'}${duration(print.added)}`,
      quiet,
      notes.filter(Boolean).join(', '),
    ];
  });
  const lines = [
    `${prints.length} prints. ${planText(options.level, quietHours ?? [])}. ${duration(changeMinutes * 60)} to change the plate, and nobody does it in the quiet hours.`,
    '',
    ...table([['', 'Print', 'Start', 'Finish', 'Takes', 'Added', 'Quiet', ''], ...rows], [0, 4, 5]),
    '',
    `Everything is done ${when(finish)}. ${sooner < SAME_SECONDS ? 'No other order is done sooner than the one you gave.' : `In the order you gave it would be ${when((given.at(-1) as QueuedPrint).finish)}, ${duration(sooner)} later.`}`,
  ];
  if (make) {
    for (const { index, at } of queue) {
      const path = made.get(index);
      const { name } = prints[index] as Print;
      lines.push(path ? `Wrote ${path}, for the start at ${when(at)}.` : `${name} needs no quiet file: started at ${when(at)} it does not touch the quiet hours.`);
    }
  } else {
    lines.push('Each quiet file is made for its own start: add --make to write them all, or give hush <file> the start yourself, for example');
    const [first] = queue;
    lines.push(`  hush ${basename((prints[(first as QueuedPrint).index] as Print).input.path)} --start ${typed((first as QueuedPrint).at)}`);
  }
  if (calendar !== undefined) lines.push(`Wrote ${calendar}. Open it and your calendar calls you at every plate change.`);
  lines.push(...usedText(job), PREDICTED);
  printOut(`${lines.join('\n')}\n`);
  return EXIT.ok;
}
