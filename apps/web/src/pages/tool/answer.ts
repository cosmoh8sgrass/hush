import { joltsOf, OWN_LIMITS, previewPlan } from '@u1-hush/core';
import type { HardStarts, HushReport, LevelTimes, Preview, PreviewStretch, PrintTimes } from '@u1-hush/core';
import { limitsKey, timingKey, type EngineOptions, type Measured } from '../../engine';
import { nextOccurrence, snap } from '../../lib/axis';
import { ENGLISH, type ToolWords } from '../../i18n/tool';
import { joltSentence } from '../../lib/jolts';
import { levelNameIn } from '../../lib/levels';
import { levelRuns } from '../../lib/timeline';
import type { LevelPick } from './form';

/** Layer times known so far, for every plate and every setting that changes them. */
export type KnownTimes = Readonly<Record<string, Omit<PrintTimes, 'quiet'> & { quiet: Readonly<Record<string, Readonly<Record<string, LevelTimes & HardStarts>>>> }>>;

export type LevelPreviews = Partial<Record<LevelPick, Preview>>;

export function learn(known: KnownTimes, measured: Measured): KnownTimes {
  const { plate } = measured;
  if ('sliced' in measured) return { ...known, [plate]: { ...measured.sliced, quiet: {} } };
  const at = known[plate];
  if (!at) return known;
  const key = timingKey(measured);
  return { ...known, [plate]: { ...at, quiet: { ...at.quiet, [key]: { ...at.quiet[key], [limitsKey(measured.level)]: measured.quiet } } } };
}

/** What the engine would plan for these options, or null while a level it needs is still being worked out. */
export function previewOf(known: KnownTimes, plate: string, options: EngineOptions): Preview | null {
  const at = known[plate];
  const quiet = at?.quiet[timingKey(options)];
  if (!at || !quiet) return null;
  const { level, startAt = 0, utcOffsetMinutes = 0, marginMinutes = 0, abTest = false } = options;
  // Built-in levels are known by their ids. Own limits have one id for all their numbers.
  const own = typeof level === 'string' ? undefined : quiet[limitsKey(level)];
  const byId = typeof level === 'string' || !own ? quiet : { ...quiet, [level.id]: own };
  return previewPlan({ ...at, quiet: byId }, { ...options, startAt, utcOffsetMinutes, marginMinutes, abTest });
}

/** A finished run in the shape of a preview, so the page draws both the same way. */
export function previewFrom(report: HushReport): Preview {
  return {
    policies: report.policies,
    loosened: report.finishBy?.loosened === true || report.budget?.loosened === true,
    stretches: levelRuns(report.layers).map((run) => ({ ...run, quiet: run.level !== 'normal' })),
    before: report.before.time,
    after: report.after.time,
    quietSeconds: report.quietSeconds,
    hardStarts: joltsOf(report),
    pauses: report.pauses,
    toolChanges: report.toolChanges,
    deadlineMet: report.finishBy?.met ?? null,
  };
}

/**
 * Changes when the quiet file has to be made again. A print that "starts now" gets a later start
 * every minute, but the file stays the same until that moves a layer in or out of the quiet hours.
 */
const LOOSENED_STEP = 5 * 60_000;

export function fileKey(options: EngineOptions, previews: ReadonlyArray<Preview | null>, startsNow: boolean): string | null {
  if (previews.length === 0 || previews.includes(null)) return null;
  const { startAt, ...rest } = options;
  const timed = options.quietHours !== undefined || options.finishBy !== undefined;
  // Limits loosened for a finish time get looser as the start moves on.
  const tight = options.finishBy !== undefined && previews.some((preview) => preview?.loosened);
  return JSON.stringify([
    rest,
    timed && !startsNow ? startAt : null,
    tight ? Math.floor((startAt ?? 0) / LOOSENED_STEP) : null,
    previews.map((preview) => [preview?.loosened, preview?.deadlineMet, preview?.stretches.map((s) => [s.level, s.lastLayer])]),
  ]);
}

export interface Answer {
  /** The headline, in two lines of its own. */
  lead: string;
  done: string;
  follow: string;
  /** The print waits for its owner somewhere. */
  pause: string | null;
}

/** Stretches with those that follow each other without a pause in the quiet joined to one. */
function quietSpans(stretches: readonly PreviewStretch[]): PreviewStretch[] {
  const spans: PreviewStretch[] = [];
  let before: PreviewStretch | undefined;
  for (const stretch of stretches) {
    const last = spans[spans.length - 1];
    if (stretch.quiet && before?.quiet && last) spans[spans.length - 1] = { ...last, lastLayer: stretch.lastLayer, end: stretch.end };
    else if (stretch.quiet) spans.push(stretch);
    before = stretch;
  }
  return spans;
}

/**
 * Seconds between two finish times as the page shows them, to the minute. "18:00" and "18:11" are
 * 11 minutes apart on the page, also when the print takes 10 minutes and 31 seconds longer.
 */
export function shownDelay({ before, after }: Preview, startAt: number): number {
  const minute = (seconds: number): number => Math.floor((startAt + seconds * 1000) / 60_000);
  return (minute(after) - minute(before)) * 60;
}

/** A smaller difference is not worth a second figure. */
const WORTH_SAYING_S = 120;

/**
 * Seconds a print takes longer when no nozzle has to be waited for, or null when that is about the
 * same. How fast the printer heats is an assumption: slower moves hide in the waits for a nozzle,
 * and with faster heaters less of them does.
 */
export function longestDelay({ before, after }: Pick<HushReport, 'before' | 'after'>): number | null {
  const hidden = before.stats.waitTime - after.stats.waitTime;
  return hidden >= WORTH_SAYING_S ? after.time - before.time + hidden : null;
}

/** What happens to this print. */
export function answerOf(preview: Preview, options: EngineOptions, words: ToolWords = ENGLISH): Answer {
  const { answer: t, levels, format } = words;
  const { startAt = 0, utcOffsetMinutes = 0, finishBy } = options;
  // Within a day of the start a clock time says enough.
  const clock = (seconds: number): string =>
    seconds < 86_400 ? format.clock(startAt + seconds * 1000, utcOffsetMinutes) : format.clockWithDay(startAt + seconds * 1000, startAt, utcOffsetMinutes);
  const nameOf = (id: string): string => levelNameIn(levels, id);
  const done = t.done(clock(preview.after));
  const pause = t.pause(preview.pauses, clock, options.quietHours !== undefined);
  const quiet = preview.stretches.filter((stretch) => stretch.quiet);
  const [first, ...others] = new Set(quiet.map((stretch) => stretch.level));
  const spans = quietSpans(preview.stretches);
  const last = preview.stretches[preview.stretches.length - 1];
  const only = spans.length === 1 ? spans[0] : undefined;

  if (first === undefined) return { lead: t.fullSpeed, done, follow: options.abTest ? t.tooShort : t.neverQuiet, pause };

  /** Null for limits of the owner's own. */
  const level = first === OWN_LIMITS ? null : nameOf(first);
  let lead: string;
  if (options.abTest) lead = others.length > 0 ? t.allLevels : t.inTurn(level);
  else if (only && only.firstLayer === 0 && only.lastLayer === last?.lastLayer) lead = others.length > 0 ? t.quietWhole : t.whole(level);
  else if (only && only.lastLayer === last?.lastLayer) lead = t.quietFrom(clock(only.start));
  else if (only?.firstLayer === 0) lead = t.quietUntil(clock(only.end));
  else if (only) lead = t.quietBetween(clock(only.start), clock(only.end));
  else lead = t.quietFor(format.duration(preview.quietSeconds));

  const added = shownDelay(preview, startAt);
  const parts = [added === 0 ? t.sameTime : (added > 0 ? t.later : t.earlier)(format.durationWords(added))];
  if (only && others.length > 0 && quiet.length <= 3) {
    parts.push(t.levels(nameOf(first), quiet.slice(1).map((stretch) => ({ level: nameOf(stretch.level), from: clock(stretch.start) }))));
  }
  const jolts = preview.hardStarts && !options.abTest ? joltSentence(preview.hardStarts, words) : null;
  if (jolts) parts.push(jolts);
  const asked = typeof options.level === 'string' && !options.quietHours?.some((window) => window.level) ? nameOf(options.level) : null;
  if (finishBy !== undefined) {
    const by = format.clockWithDay(finishBy, startAt, utcOffsetMinutes);
    if (!preview.deadlineMet) parts.push(t.tooLong(by));
    else parts.push(preview.loosened ? t.loosened(asked, by) : t.inTime(by));
  } else if (options.addAtMost !== undefined && preview.loosened) {
    parts.push(t.loosenedToAdd(asked, format.durationWords(options.addAtMost)));
  }
  return { lead, done, follow: format.join(...parts), pause };
}

const FULL_SPEED_STEP = 5;

/**
 * The latest start, on a round five minutes, with which the print is over before the quiet hours
 * and nothing is slowed. Null when that time has passed or when the print is not slowed anyway.
 */
export function fullSpeedStart(preview: Preview, options: EngineOptions, now: number, planAt: (startAt: number) => Preview | null): number | null {
  const { quietHours, startAt = 0, utcOffsetMinutes = 0, marginMinutes = 0 } = options;
  if (!quietHours || preview.quietSeconds === 0) return null;
  const begins = quietHours.map((window) => nextOccurrence(window, startAt, utcOffsetMinutes)?.start ?? Infinity);
  const latest = Math.min(...begins) - (marginMinutes * 60 + preview.before) * 1000;
  let at = snap(latest, FULL_SPEED_STEP, utcOffsetMinutes);
  // A print that ends on the minute the margin begins still touches it.
  if (at >= latest) at -= FULL_SPEED_STEP * 60_000;
  return Number.isFinite(at) && at > now && planAt(at)?.quietSeconds === 0 ? at : null;
}
