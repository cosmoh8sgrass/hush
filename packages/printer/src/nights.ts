import { HUSH_CFG, settingsIn } from './config.js';
import { madeByHush } from './files.js';
import { getResult, readConfig } from './moonraker.js';
import { nightStatus } from './night.js';
import { daysIn, endOf, formatSchedule, minuteOf, parseSchedule, type NightLevel, type NightSchedule } from './schedule.js';

/**
 * The prints that ran in quiet hours, out of the printer's own record (Moonraker's history.py), and
 * what can be known about whether they ran quiet. The record says when a print ran and which file it
 * was. It does not say whether quiet mode was on, so this never claims more than one of `QuietBy`.
 */

const MINUTE = 60_000;
const DAY = 86_400_000;

/** A print is asked for from this long before the first day: it may have run into it. */
const LONGEST = 5 * DAY;

/** How many files are looked into at the same time. The printer's own computer is a small one. */
const AT_ONCE = 4;

/**
 * - `file`: Hush made the file. It is still on the printer as it was printed, and says so.
 * - `hours`: the print ran while the printer's night hours were set as they are now.
 * - `name`: it has the name of a file from Hush, but that file is gone or was replaced.
 * - `unknown`: nothing says that it ran quiet. Somebody may still have switched it by hand.
 */
export type QuietBy = 'file' | 'hours' | 'name' | 'unknown';

export interface NightPrint {
  /** Path in the `gcodes` folder. */
  path: string;
  name: string;
  /** By the printer's clock, in epoch milliseconds. The end of a print that runs is now. */
  start: number;
  end: number;
  /** What Moonraker calls its end: completed, cancelled, error, in_progress and a few more. */
  status: string;
  /** How much of it fell into quiet hours. */
  nightSeconds: number;
  quiet: QuietBy;
  /** The file is still there, unchanged since the print. */
  there: boolean;
}

export interface Nights {
  since: number;
  until: number;
  /** The quiet hours that were counted, or null when none are known: then `prints` is empty. */
  hours: NightSchedule | null;
  /** The hours are those of the printer, not of whoever asks. */
  ofPrinter: boolean;
  /** When the printer's night hours were last changed. Null when it has none, or that cannot be known. */
  setSince: number | null;
  /** Those that ran in quiet hours, the newest first. */
  prints: NightPrint[];
  /** How many ran only at other times. */
  others: number;
  /** How many were in quiet hours for less than `leastSeconds`, and are not in `prints`. */
  brief: number;
  /** How many have no end in the record, as after a power cut. How long they ran is not known, so they are in no other number. */
  cut: number;
  /** When the printer's record begins, when that is later than `since`. */
  recordFrom: number | null;
  /** Minutes the printer's clock is ahead of this computer's. The record goes by the printer's. */
  clockAhead: number;
}

/** The level of quiet hours at a moment of this computer's clock, or null outside them. */
export function levelAt(schedule: NightSchedule, at: Date): NightLevel | null {
  const minute = at.getHours() * 60 + at.getMinutes();
  const today = (at.getDay() + 6) % 7;
  for (const entry of schedule) {
    const days = daysIn(schedule, entry);
    for (const span of entry.spans) {
      const [from, to] = [minuteOf(span.start) ?? 0, endOf(span.end) ?? 0];
      const [startsToday, startedYesterday] = [days.includes(today), days.includes((today + 6) % 7)];
      const inside = to > from ? startsToday && minute >= from && minute < to : (startsToday && minute >= from) || (startedYesterday && minute < to);
      if (inside) return span.level;
    }
  }
  return null;
}

/** Seconds between two moments that lie in quiet hours. Minute by minute, so that a change of the clocks in the night comes out right. */
export function secondsIn(schedule: NightSchedule, start: number, end: number): number {
  let seconds = 0;
  for (let at = start; at < end; ) {
    const next = Math.min(end, (Math.floor(at / MINUTE) + 1) * MINUTE);
    if (levelAt(schedule, new Date(at)) !== null) seconds += (next - at) / 1000;
    at = next;
  }
  return seconds;
}

interface Job {
  path: string;
  start: number;
  /** Null when the record has none. */
  end: number | null;
  status: string;
  there: boolean;
}

function jobOf(row: Record<string, unknown>, now: number): Job[] {
  const { filename, start_time: from, end_time: to, status, exists } = row;
  if (typeof filename !== 'string' || typeof from !== 'number') return [];
  // Moonraker writes a print down when it starts and when it ends. After a power cut there was no end to write.
  const end = typeof to === 'number' && to >= from ? to * 1000 : status === 'in_progress' ? now : null;
  return [{ path: filename, start: from * 1000, end, status: String(status), there: exists === true }];
}

async function jobs(base: string, query: string, now: number): Promise<Job[]> {
  const { jobs: rows } = (await getResult(base, `/server/history/list?${query}`)) as { jobs?: Array<Record<string, unknown>> };
  return (rows ?? []).flatMap((row) => jobOf(row, now));
}

/** What the printer takes for now. Its own computer's clock, which writes the record. */
async function printersNow(base: string): Promise<number | null> {
  const { moonraker_stats: stats } = (await getResult(base, '/machine/proc_stats')) as { moonraker_stats?: Array<{ time?: unknown }> };
  const time = stats?.at(-1)?.time;
  return typeof time === 'number' ? time * 1000 : null;
}

/**
 * The night hours that the printer has, and since when they are the ones it has. They are written into
 * hush.cfg, so they have been so at least since that file was last written.
 */
async function hoursOfPrinter(base: string): Promise<{ hours: NightSchedule; since: number | null } | null> {
  const { installed, hours: text } = await nightStatus(base);
  if (!installed || text === null) return null;
  const hours = parseSchedule(text);
  const list = (await getResult(base, '/server/files/list?root=config')) as Array<{ path?: unknown; modified?: unknown }>;
  const file = Array.isArray(list) ? list.find(({ path }) => typeof path === 'string' && (path === HUSH_CFG || path.endsWith(`/${HUSH_CFG}`))) : undefined;
  if (file === undefined || typeof file.modified !== 'number') return { hours, since: null };
  // Hours that were typed in the console are not in the file, and then nothing says since when they hold.
  const kept = settingsIn((await readConfig(base, String(file.path))) ?? '')?.hours ?? null;
  const same = kept !== null && formatSchedule(parseSchedule(kept)) === formatSchedule(hours);
  return { hours, since: same ? file.modified * 1000 : null };
}

async function inTurns<T>(items: readonly T[], run: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => {
      for (let i = next++; i < items.length; i = next++) await run(items[i] as T);
    }),
  );
}

export interface NightsAsked {
  /** The hours to count. Without them, those of the printer. */
  hours?: NightSchedule | null;
  /** For a printer that has none. */
  usual?: NightSchedule | null;
  days?: number;
  /** Shorter stays in quiet hours are left out: a print that was started by mistake is no night. */
  leastSeconds?: number;
  now?: number;
}

export async function nightsSoFar(base: string, { hours: asked = null, usual = null, days = 30, leastSeconds = 60, now = Date.now() }: NightsAsked = {}): Promise<Nights> {
  const [printers, theirs] = await Promise.all([hoursOfPrinter(base), printersNow(base)]);
  const until = theirs ?? now;
  const since = until - days * DAY;
  const hours = asked ?? printers?.hours ?? usual;
  const [rows, first] = await Promise.all([jobs(base, `since=${(since - LONGEST) / 1000}&limit=0&order=desc`, until), jobs(base, 'limit=1&order=asc', until)]);
  const begun = first[0]?.start ?? null;
  const recent = rows.flatMap((job) => (job.end !== null && job.end > since ? [{ ...job, end: job.end }] : []));
  const cut = rows.filter(({ start, end }) => end === null && start > since).length;

  const made = new Map<string, boolean>();
  const prints: NightPrint[] = [];
  let brief = 0;
  for (const { path, start, end, status, there } of hours === null ? [] : recent) {
    const nightSeconds = secondsIn(hours as NightSchedule, Math.max(start, since), end);
    if (nightSeconds < leastSeconds) {
      if (nightSeconds > 0) brief++;
      continue;
    }
    // Night hours take hold at the first layer. A print that ran already when they were set may be further.
    const set = printers !== null && printers.since !== null && start >= printers.since && secondsIn(printers.hours, start, end) > 0;
    prints.push({ path, name: path.slice(path.lastIndexOf('/') + 1), start, end, status, nightSeconds, quiet: set ? 'hours' : /_hush(_plate_\d+)?\.gcode$/i.test(path) ? 'name' : 'unknown', there });
  }
  await inTurns([...new Set(prints.filter(({ there }) => there).map(({ path }) => path))], async (path) => {
    // A file that cannot be read now is one that nothing is known of.
    made.set(path, await madeByHush(base, path).catch(() => false));
  });
  for (const print of prints) {
    if (!print.there) continue;
    if (made.get(print.path) === true) print.quiet = 'file';
    else if (print.quiet === 'name') print.quiet = 'unknown';
  }

  return {
    since,
    until,
    hours,
    ofPrinter: asked === null && printers !== null,
    setSince: printers?.since ?? null,
    prints,
    others: recent.length - prints.length - brief,
    brief,
    cut,
    recordFrom: begun !== null && begun > since ? begun : null,
    // Without the zero added, two equal clocks are "-0" apart.
    clockAhead: Math.round((until - now) / MINUTE) + 0,
  };
}

/** How many there are of a kind, and their hours in the quiet hours. */
export function nightsBy(prints: readonly NightPrint[], quiet: QuietBy): { count: number; seconds: number } {
  const some = prints.filter((print) => print.quiet === quiet);
  return { count: some.length, seconds: some.reduce((sum, { nightSeconds }) => sum + nightSeconds, 0) };
}
