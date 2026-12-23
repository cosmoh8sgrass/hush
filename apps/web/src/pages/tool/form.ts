import { LONGEST_WAIT, OWN_LIMITS, ownLimits, windowsOf, type DayHours, type LimitChanges, type QuietWindow } from '@u1-hush/core';
import type { EngineOptions, Level, QuietLevelId } from '../../engine';
import { fromDateTimeInputValue, parseClock, runtimeUtcOffset, toDateTimeInputValue } from '../../lib/format';
import { QUIET_LEVELS } from '../../lib/levels';

/** What the owner may pick: a built-in level, or limits of their own. */
export type LevelPick = QuietLevelId | typeof OWN_LIMITS;

export interface FormState {
  level: LevelPick;
  /** An owner's own limits: what they changed on a built-in level. Kept while another level is picked. */
  own: { base: QuietLevelId; changes: LimitChanges };
  when: 'whole' | 'hours';
  windows: QuietWindow[];
  /** Hours of their own for some days, 0 for Monday. No window: not quiet on those days. `windows` is then for the others. */
  otherDays: { days: number[]; windows: QuietWindow[] } | null;
  startMode: 'now' | 'at';
  /** `datetime-local` value, used when `startMode` is "at". */
  startValue: string;
  /** The printer is started now and stands still until `startValue`. Counts only while `startMode` is "at". */
  wait: boolean;
  timeLimit: 'none' | 'finishBy' | 'addAtMost';
  finishByValue: string;
  /** Minutes the print may take longer than as sliced. */
  addAtMost: number;
  /** Null until the owner touches the switch; the timing then decides (see `protectsSurface`). */
  protectSurface: boolean | null;
  limitAuxFan: boolean;
  limitCoverFan: boolean;
  lightOff: boolean;
  abTest: boolean;
  /** The test print tries every built-in level in turn, not only the one chosen. Counts only while `abTest` is on. */
  abAll: boolean;
}

export const DEFAULT_WINDOW: QuietWindow = { start: '22:00', end: '07:00' };

export function defaultForm(): FormState {
  return {
    level: 'night',
    own: { base: 'night', changes: {} },
    when: 'whole',
    windows: [{ ...DEFAULT_WINDOW }],
    otherDays: null,
    startMode: 'now',
    startValue: '',
    wait: false,
    timeLimit: 'none',
    finishByValue: '',
    addAtMost: 30,
    protectSurface: null,
    limitAuxFan: true,
    limitCoverFan: true,
    lightOff: false,
    abTest: false,
    abAll: false,
  };
}

/** How the print is timed, which is what decides the default for "Protect surface finish". */
export type Timing = 'whole' | 'hours' | 'ab';

export function timingOf(form: FormState): Timing {
  return form.abTest ? 'ab' : form.when;
}

/**
 * Whether outer walls are left as sliced. The engine's own default is used until the owner
 * chooses: on only when some layers stay as sliced, because only then can a slowed wall
 * sit next to an untouched one and show as a change in sheen.
 */
export function protectsSurface(form: FormState): boolean {
  return form.protectSurface ?? timingOf(form) === 'hours';
}

/** The limits behind the owner's pick. */
export function levelOf({ level, own }: Pick<FormState, 'level' | 'own'>): Level {
  return level === OWN_LIMITS ? ownLimits(own.base, own.changes) : level;
}

export type BuildResult =
  | { ok: true; options: EngineOptions }
  | { ok: false; errors: string[] };

export const MARGIN_MINUTES = 10;

/** Whether the file is to hold the printer until the start, which an A/B test has no use for. */
export const waits = ({ startMode, wait, abTest }: Pick<FormState, 'startMode' | 'wait' | 'abTest'>): boolean => startMode === 'at' && wait && !abTest;

/** The quiet hours as entries by day. */
export function dayHours({ windows, otherDays }: Pick<FormState, 'windows' | 'otherDays'>): DayHours[] {
  const spans = (list: readonly QuietWindow[]): DayHours['spans'] => list.map(({ start, end, level }) => ({ start, end, level }));
  return [{ days: null, spans: spans(windows) }, ...(otherDays ? [{ days: otherDays.days, spans: spans(otherDays.windows) }] : [])];
}

/** Turn the form into engine options, or say what is missing. */
export function buildOptions(form: FormState, now: number): BuildResult {
  const errors: string[] = [];

  let startAt = now;
  if (form.startMode === 'at') {
    const chosen = fromDateTimeInputValue(form.startValue);
    if (chosen === null) errors.push('Choose the date and time the print starts.');
    else startAt = chosen;
    if (chosen !== null && waits(form)) {
      if (chosen <= now) errors.push('That start has passed. Choose a later one, or start now.');
      else if (chosen - now > LONGEST_WAIT * 1000) errors.push(`The printer can wait for up to ${LONGEST_WAIT / 3600} hours. Choose an earlier start, or press start yourself.`);
    }
  }

  // The engine ignores quiet hours and finish-by in A/B test mode, so neither is sent or checked.
  let quietHours: QuietWindow[] | null = null;
  if (form.when === 'hours' && !form.abTest) {
    const all = [...form.windows, ...(form.otherDays?.windows ?? [])];
    all.forEach((window, i) => {
      const label = all.length > 1 ? `Quiet window ${i + 1}` : 'The quiet window';
      if (parseClock(window.start) === null || parseClock(window.end) === null) {
        errors.push(`${label} needs a start and an end time.`);
      } else if (window.start === window.end) {
        errors.push(`${label} starts and ends at the same time. To quiet everything, choose "The whole print".`);
      }
    });
    if (form.windows.length === 0) errors.push('Add at least one quiet window.');
    if (form.otherDays?.days.length === 0) errors.push('Pick at least one day for the other hours, or remove them.');
    quietHours = windowsOf(dayHours(form));
  }

  let finishBy: number | undefined;
  if (form.timeLimit === 'finishBy' && !form.abTest) {
    const chosen = fromDateTimeInputValue(form.finishByValue);
    if (chosen === null) errors.push('Choose the time the print must finish by, or switch that option off.');
    else if (chosen <= startAt) errors.push('The finish-by time is before the print starts.');
    else finishBy = chosen;
  }

  if (errors.length > 0) return { ok: false, errors };

  const options: EngineOptions = {
    level: levelOf(form),
    startAt,
    utcOffsetMinutes: runtimeUtcOffset(startAt),
    marginMinutes: MARGIN_MINUTES,
    // Always sent, so the file is made with exactly what the switch showed.
    protectSurface: protectsSurface(form),
    // Own limits hold the fans' ceilings themselves.
    limitAuxFan: form.level === OWN_LIMITS || form.limitAuxFan,
    limitCoverFan: form.level === OWN_LIMITS || form.limitCoverFan,
  };
  if (form.lightOff) options.lightOff = true;
  if (quietHours !== null) options.quietHours = quietHours;
  if (finishBy !== undefined) options.finishBy = finishBy;
  if (form.timeLimit === 'addAtMost' && !form.abTest) options.addAtMost = form.addAtMost * 60;
  if (form.abTest) options.abTest = true;
  if (form.abTest && form.abAll) options.abLevels = QUIET_LEVELS;

  return { ok: true, options };
}

/** A file Hush gave its name to, which a watched folder is full of. */
export function hasQuietName(name: string): boolean {
  return /_hush( ?\(\d+\))?(\.gcode|\.gcode\.3mf|\.3mf)$/i.test(name);
}

/** True when a file name looks like something the engine can open. */
export function acceptsFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith('.gcode') || lower.endsWith('.3mf');
}
