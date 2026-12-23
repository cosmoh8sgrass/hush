import { closeSync, mkdirSync, openSync, readdirSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { HUSH_VERSION, isHushed } from '@u1-hush/core';
import { stillAlive } from '../alive.js';
import { parseArgs } from '../args.js';
import type { ParsedArgs } from '../args.js';
import { EXIT, RefusedError, UsageError, reasonFor } from '../errors.js';
import { isFolder, openInput, quietPath, writeWhole } from '../files.js';
import { clock, duration, percent } from '../format.js';
import { isPrintName, isQuietName } from '../inputs.js';
import { HOW_OPTIONS, jobFrom } from '../job.js';
import { clockNote, onStop } from '../serve.js';
import { usedText } from '../settings.js';
import type { FromSettings } from '../settings.js';
import { quietOne, resultOf, sendAddress } from './quiet.js';
import type { Done } from './quiet.js';
import { printError, printOut } from '../terminal.js';

export const SPEC = {
  flags: [...HOW_OPTIONS.flags, 'in-place', 'all', 'to-printer', 'json', 'quiet'],
  values: [...HOW_OPTIONS.values, 'output', 'send'],
  short: { o: 'output' },
} as const;

/** The folder is read this often. File events are quicker, but they get lost on network drives and in containers. */
const LOOK_EVERY_MS = 1000;

/**
 * A file counts as finished when its size and time have stood still for this long. Orca writes a
 * print under another name and renames it, so this is for a copy that arrives over the network.
 */
const STILL_MS = 2000;

/** What a file is, so far as a watcher cares: a new export of the same name has another one. */
function stampOf(path: string): string | null {
  const stat = statSync(path, { throwIfNoEntry: false });
  return stat === undefined || !stat.isFile() ? null : `${stat.size}:${stat.mtimeMs}`;
}

interface Seen {
  stamp: string;
  since: number;
  done: boolean;
  /** True once the owner was told that this file is waiting, so it is said one time. */
  told: boolean;
}

/** Remembers what is in the folder and says which files are new and finished. */
class Folder {
  private readonly seen = new Map<string, Seen>();

  constructor(readonly path: string) {}

  /** Prints in the folder, Hush's own copies left out. */
  prints(): Array<{ path: string; stamp: string }> {
    return readdirSync(this.path)
      .filter((name) => isPrintName(name) && !isQuietName(name))
      .sort()
      .flatMap((name) => {
        const path = join(this.path, name);
        const stamp = stampOf(path);
        return stamp === null ? [] : [{ path, stamp }];
      });
  }

  ready(now: number): string[] {
    const prints = this.prints();
    const here = new Set(prints.map(({ path }) => path));
    for (const path of this.seen.keys()) if (!here.has(path)) this.seen.delete(path);
    const found: string[] = [];
    for (const { path, stamp } of prints) {
      const known = this.seen.get(path);
      if (known?.stamp !== stamp) this.seen.set(path, { stamp, since: now, done: false, told: false });
      else if (!known.done && now - known.since >= STILL_MS) found.push(path);
    }
    return found;
  }

  stamp(path: string): string | undefined {
    return this.seen.get(path)?.stamp;
  }

  /** Finished with this file until it no longer looks like `stamp`. */
  done(path: string, stamp: string): void {
    this.seen.set(path, { stamp, since: 0, done: true, told: false });
  }

  /** True the first time it is asked about a file. */
  tellOnce(path: string): boolean {
    const known = this.seen.get(path);
    if (known === undefined || known.told) return false;
    return (known.told = true);
  }
}

/** The file changed while its quiet copy was being made: the slicer is at it again. */
class Overtaken extends Error {}

/** Another program (a G-code viewer, say) has the file open in a way that keeps Hush out. */
function isHeld(path: string, mode: 'r' | 'r+'): boolean {
  try {
    closeSync(openSync(path, mode));
    return false;
  } catch (error) {
    return ['EBUSY', 'EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '');
  }
}

function isNewer(path: string, than: string): boolean {
  const mine = statSync(path, { throwIfNoEntry: false });
  const other = statSync(than, { throwIfNoEntry: false });
  return mine !== undefined && other !== undefined && mine.mtimeMs >= other.mtimeMs;
}

function doneText(done: Done): string {
  const name = basename(done.input);
  const parts = done.outcomes.map(({ name: plate, report, changed }) => {
    const cost = changed ? `${duration(report.after.time)}, ${duration(report.timeAddedSeconds)} ${report.timeAddedSeconds < 0 ? 'shorter' : 'longer'} (${report.timeAddedSeconds < 0 ? '-' : '+'}${percent(report.timeAddedPercent)})` : 'nothing to change';
    return done.outcomes.length > 1 ? `${plate} ${cost}` : cost;
  });
  const where = done.output === null ? '' : resolve(done.output) === resolve(done.input) ? ' Changed in place.' : ` Wrote ${basename(done.output)}.`;
  const sent = done.sent === null ? '' : ` Uploaded as ${done.sent.path}; start it on the touchscreen.`;
  return `${name}: ${parts.join('; ')}.${where}${sent}`;
}

function checkFolder(args: ParsedArgs): string {
  if (args.positionals.length !== 1) throw new UsageError('hush watch takes one folder: hush watch <folder>');
  const path = args.positionals[0] as string;
  if (!isFolder(path)) throw new RefusedError(`${path} is not a folder. Give hush watch the folder your slicer exports to.`);
  return path;
}

/**
 * Quiet every sliced file that lands in a folder. It goes on until it is stopped, so nothing that
 * one file does may end it: whatever goes wrong is said in one line and the next file is waited for.
 */
export async function watchCommand(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv, SPEC);
  const folder = new Folder(checkFolder(args));
  const inPlace = args.flags.has('in-place');
  const into = args.values.get('output');
  if (inPlace && into !== undefined) throw new UsageError('Use either --in-place or -o, not both.');
  if (into !== undefined && !isFolder(into)) {
    if (stampOf(into) !== null) throw new UsageError(`-o is the folder for the quiet files, and ${into} is a file.`);
    mkdirSync(into, { recursive: true });
  }
  const sendTo = sendAddress(args.values.get('send'), args.flags.has('to-printer'));
  const json = args.flags.has('json');
  const silent = args.flags.has('quiet');
  const target = (path: string): string => {
    const twin = quietPath(path, 'gcode');
    return inPlace ? path : into === undefined ? twin : join(into, basename(twin));
  };
  const time = (): string => clock(Date.now(), Date.now(), -new Date().getTimezoneOffset());
  const say = (text: string): void => void (json || silent || printOut(`${text}\n`));
  const complain = (path: string, reason: string): void => {
    if (json) printOut(`${JSON.stringify({ hush: HUSH_VERSION, command: 'watch', input: path, error: reason })}\n`);
    else printError(`${time()}  ${reason.startsWith(basename(path)) ? '' : `${basename(path)}: `}${reason}\n`);
  };

  // A mistake in the options is found now, not when the first file comes.
  let settings: FromSettings = jobFrom(args, Date.now());
  let left = 0;
  for (const { path, stamp } of folder.prints()) {
    if (args.flags.has('all') && (inPlace || !isNewer(target(path), path))) continue;
    folder.done(path, stamp);
    left += 1;
  }
  const what = inPlace ? 'is changed in place' : `gets a quiet copy ${into === undefined ? 'next to it' : `in ${into}`}`;
  say(`Watching ${resolve(folder.path)}. Every sliced file that lands there ${what}${sendTo === undefined ? '' : ' and goes to the printer'}. Press Ctrl+C to stop.`);
  if (left > 0) say(args.flags.has('all') ? `${left} already ${left === 1 ? 'has its quiet copy' : 'have their quiet copies'}.` : `${left} already there ${left === 1 ? 'is' : 'are'} left alone. Start with --all to quiet ${left === 1 ? 'it' : 'those without a quiet copy'} too.`);
  for (const line of [...usedText(settings), ...clockNote()]) say(line);

  const one = async (path: string): Promise<void> => {
    const stamp = folder.stamp(path) as string;
    const out = target(path);
    const held = isHeld(path, inPlace ? 'r+' : 'r') ? 'it' : stampOf(out) !== null && isHeld(out, 'r+') ? basename(out) : null;
    if (held !== null) {
      if (folder.tellOnce(path)) complain(path, `waiting, because ${held} is open in another program or may not be written.`);
      return;
    }
    // The stamp from before the work, so an export that comes in the meantime counts as new.
    let handled = stamp;
    try {
      const input = openInput(path);
      if (input.file.plates.some((plate) => isHushed(plate.gcode))) {
        say(`${time()}  ${basename(path)}: already quiet, left alone.`);
        folder.done(path, handled);
        return;
      }
      const job = jobFrom(args, Date.now());
      if (JSON.stringify(job.fromSettings) !== JSON.stringify(settings.fromSettings)) {
        settings = job;
        for (const line of usedText(settings)) say(line);
      }
      const done = await quietOne(input, { job, inPlace, explicit: out, plate: undefined, sendTo, showProgress: false }, (to, bytes) => {
        if (stampOf(path) !== stamp) throw new Overtaken();
        writeWhole(to, bytes);
        if (inPlace) handled = stampOf(path) ?? stamp;
      });
      if (json) printOut(`${JSON.stringify({ hush: HUSH_VERSION, command: 'watch', settings, ...resultOf(done, { inPlace, job }) })}\n`);
      say(`${time()}  ${doneText(done)}`);
    } catch (error) {
      if (error instanceof Overtaken) return;
      complain(path, reasonFor(error));
    }
    folder.done(path, handled);
  };

  const stop = new AbortController();
  onStop(() => stop.abort());
  let away = false;
  while (!stop.signal.aborted) {
    try {
      for (const path of folder.ready(Date.now())) {
        if (!stop.signal.aborted) await one(path);
      }
      if (away) say(`${time()}  The folder is back.`);
      away = false;
      stillAlive();
    } catch (error) {
      if (!away) complain(folder.path, `the folder cannot be read (${error instanceof Error ? error.message : String(error)}). Waiting for it to come back.`);
      away = true;
    }
    await sleep(LOOK_EVERY_MS, undefined, { signal: stop.signal }).catch(() => undefined);
  }
  return EXIT.ok;
}
