import { previewPlan } from '@u1-hush/core';
import type { HushReport, Preview, PreviewOptions, PrintTimes, QuietLevel } from '@u1-hush/core';
import type { EngineOptions, Measured, QuietLevelId, TimingOptions } from '../../engine';
import { nextOccurrence, snap } from '../../lib/axis';
import { formatClock, formatClockWithDay, formatDuration, formatDurationWords } from '../../lib/format';
import { LEVEL_LOOK } from '../../lib/levels';
import { levelRuns } from '../../lib/timeline';

/** Layer times known so far, for every plate and every setting that changes them. */
export type KnownTimes = Readonly<Record<string, Pick<PrintTimes, 'lead' | 'normal' | 'tail'> & { quiet: Readonly<Record<string, PrintTimes['quiet']>> }>>;

export type LevelPreviews = Partial<Record<QuietLevelId, Preview>>;

const settingKey = ({ protectSurface, limitAuxFan }: TimingOptions): string => `${protectSurface}|${limitAuxFan}`;

export function learn(known: KnownTimes, measured: Measured): KnownTimes {
  const { plate } = measured;
  if ('sliced' in measured) return { ...known, [plate]: { ...measured.sliced, quiet: {} } };
  const at = known[plate];
  if (!at) return known;
  const key = settingKey(measured);
  return { ...known, [plate]: { ...at, quiet: { ...at.quiet, [key]: { ...at.quiet[key], [measured.level]: measured.quiet } } } };
}

/** What the engine would plan for these options, or null while a level it needs is still being worked out. */
export function previewOf(known: KnownTimes, plate: string, options: EngineOptions, change: Partial<PreviewOptions> = {}): Preview | null {
  const at = known[plate];
  const quiet = at?.quiet[settingKey({ protectSurface: options.protectSurface === true, limitAuxFan: options.limitAuxFan !== false })];
  if (!at || !quiet) return null;
  const { quietHours, finishBy, abTest, startAt = 0, utcOffsetMinutes = 0, marginMinutes = 0 } = options;
  const asked: PreviewOptions = { level: options.level as QuietLevel, startAt, utcOffsetMinutes, marginMinutes };
  if (quietHours) asked.quietHours = quietHours;
  if (finishBy !== undefined) asked.finishBy = finishBy;
  if (abTest) asked.abTest = true;
  return previewPlan({ lead: at.lead, normal: at.normal, tail: at.tail, quiet }, { ...asked, ...change });
}

/** A finished run in the shape of a preview, so the page draws both the same way. */
export function previewFrom(report: HushReport): Preview {
  return {
    level: report.policy.id as QuietLevel,
    stretches: levelRuns(report.layers).map(({ level, ...stretch }) => ({ ...stretch, quiet: level !== 'normal' })),
    before: report.before.time,
    after: report.after.time,
    quietSeconds: report.quietSeconds,
    deadlineMet: report.finishBy?.met ?? null,
  };
}

/**
 * Changes when the quiet file has to be made again. A print that "starts now" gets a later start
 * every minute, but the file stays the same until that moves a layer in or out of the quiet hours.
 */
export function fileKey(options: EngineOptions, previews: ReadonlyArray<Preview | null>, startsNow: boolean): string | null {
  if (previews.length === 0 || previews.includes(null)) return null;
  const { startAt, ...rest } = options;
  const timed = options.quietHours !== undefined || options.finishBy !== undefined;
  return JSON.stringify([
    rest,
    timed && !startsNow ? startAt : null,
    previews.map((preview) => [preview?.level, preview?.deadlineMet, preview?.stretches.map((s) => [s.quiet, s.lastLayer])]),
  ]);
}

export interface Answer {
  /** The headline, in two lines of its own. */
  lead: string;
  done: string;
  follow: string;
}

const levelText = (level: QuietLevelId): string => LEVEL_LOOK[level].name;

/**
 * Seconds between two finish times as the page shows them, to the minute. "18:00" and "18:11" are
 * 11 minutes apart on the page, also when the print takes 10 minutes and 31 seconds longer.
 */
export function shownDelay({ before, after }: Preview, startAt: number): number {
  const minute = (seconds: number): number => Math.floor((startAt + seconds * 1000) / 60_000);
  return (minute(after) - minute(before)) * 60;
}

/** What happens to this print. */
export function answerOf(preview: Preview, options: EngineOptions): Answer {
  const { startAt = 0, utcOffsetMinutes = 0, finishBy } = options;
  // Within a day of the start a clock time says enough.
  const clock = (seconds: number): string =>
    seconds < 86_400 ? formatClock(startAt + seconds * 1000, utcOffsetMinutes) : formatClockWithDay(startAt + seconds * 1000, startAt, utcOffsetMinutes);
  const done = `done at ${clock(preview.after)}.`;
  const level = levelText(preview.level);
  const quiet = preview.stretches.filter((stretch) => stretch.quiet);
  const last = preview.stretches[preview.stretches.length - 1];
  const only = quiet.length === 1 ? quiet[0] : undefined;

  if (quiet.length === 0) {
    return {
      lead: 'Full speed all the way,',
      done,
      follow: options.abTest ? 'This print is too short to compare two modes, so nothing is changed.' : 'It never runs into your quiet hours, so nothing is slowed.',
    };
  }

  let lead: string;
  if (options.abTest) lead = `Normal and ${level} in turn,`;
  else if (only && preview.stretches.length === 1) lead = `${level} mode all the way,`;
  else if (only && only === last) lead = `Quiet from ${clock(only.start)},`;
  else if (only?.firstLayer === 0) lead = `Quiet until ${clock(only.end)},`;
  else if (only) lead = `Quiet from ${clock(only.start)} to ${clock(only.end)},`;
  else lead = `Quiet for ${formatDuration(preview.quietSeconds)},`;

  const added = shownDelay(preview, startAt);
  const parts = [added === 0 ? 'At the same time as sliced.' : `${capital(formatDurationWords(added))} ${added > 0 ? 'later' : 'earlier'} than as sliced.`];
  if (finishBy !== undefined) {
    const by = formatClockWithDay(finishBy, startAt, utcOffsetMinutes);
    if (!preview.deadlineMet) parts.push(`No quiet level finishes by ${by}. ${level} comes closest.`);
    else if (preview.level !== options.level) parts.push(`${levelText(options.level as QuietLevelId)} would miss ${by}, so this uses ${level}.`);
    else parts.push(`In time for ${by}.`);
  }
  return { lead, done, follow: parts.join(' ') };
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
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
