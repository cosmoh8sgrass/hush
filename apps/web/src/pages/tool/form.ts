import type { QuietWindow } from '@u1-hush/core';
import type { EngineOptions, LevelTable, QuietLevelId } from '../../engine';
import { fromDateTimeInputValue, parseClock, runtimeUtcOffset, toDateTimeInputValue } from '../../lib/format';

export interface FormState {
  level: QuietLevelId;
  when: 'whole' | 'hours';
  windows: QuietWindow[];
  startMode: 'now' | 'at';
  /** `datetime-local` value, used when `startMode` is "at". */
  startValue: string;
  finishByOn: boolean;
  finishByValue: string;
  protectSurface: boolean;
  limitAuxFan: boolean;
  abTest: boolean;
  abBlockSeconds: number;
}

export const DEFAULT_WINDOW: QuietWindow = { start: '22:00', end: '07:00' };
/** The first choice is the engine's own default block length. */
export const AB_BLOCK_CHOICES = [90, 180, 300, 600] as const;

export function defaultForm(): FormState {
  return {
    level: 'night',
    when: 'whole',
    windows: [{ ...DEFAULT_WINDOW }],
    startMode: 'now',
    startValue: '',
    finishByOn: false,
    finishByValue: '',
    protectSurface: true,
    limitAuxFan: true,
    abTest: false,
    abBlockSeconds: AB_BLOCK_CHOICES[0],
  };
}

/**
 * Starting point for sample data: a print that begins in the evening and runs into the
 * default quiet hours, so the sample shows a mode switch part-way through.
 */
export function sampleForm(now: number): FormState {
  const start = new Date(now);
  start.setHours(19, 30, 0, 0);
  return { ...defaultForm(), when: 'hours', startMode: 'at', startValue: toDateTimeInputValue(start.getTime()) };
}

/**
 * What the result view needs to remember about the options a run was made with. The
 * start time and clock offset are not here: the report states the ones the engine used.
 */
export interface Submitted {
  /** Null when the whole print is quiet, and in A/B test mode. */
  quietHours: QuietWindow[] | null;
  marginMinutes: number;
  protectSurface: boolean;
  abBlockSeconds: number | null;
  /** Compared with the live form to tell when a result is out of date. */
  signature: string;
}

export type BuildResult =
  | { ok: true; options: EngineOptions; submitted: Submitted }
  | { ok: false; errors: string[] };

export const MARGIN_MINUTES = 10;

export function formSignature(form: FormState): string {
  return JSON.stringify(form);
}

/**
 * Turn the form into engine options. `levels` may be null when the engine could not
 * provide its table; the aux-fan switch then has nothing to edit and the level id is sent as is.
 */
export function buildOptions(form: FormState, levels: LevelTable | null, now: number): BuildResult {
  const errors: string[] = [];

  let startAt = now;
  if (form.startMode === 'at') {
    const chosen = fromDateTimeInputValue(form.startValue);
    if (chosen === null) errors.push('Choose the date and time the print starts.');
    else startAt = chosen;
  }

  // The engine ignores quiet hours and finish-by in A/B test mode, so neither is sent or checked.
  let quietHours: QuietWindow[] | null = null;
  if (form.when === 'hours' && !form.abTest) {
    quietHours = [];
    form.windows.forEach((window, i) => {
      const label = form.windows.length > 1 ? `Quiet window ${i + 1}` : 'The quiet window';
      if (parseClock(window.start) === null || parseClock(window.end) === null) {
        errors.push(`${label} needs a start and an end time.`);
      } else if (window.start === window.end) {
        errors.push(`${label} starts and ends at the same time. To quiet everything, choose "The whole print".`);
      } else {
        quietHours?.push({ start: window.start, end: window.end });
      }
    });
    if (form.windows.length === 0) errors.push('Add at least one quiet window.');
  }

  let finishBy: number | undefined;
  if (form.finishByOn && !form.abTest) {
    const chosen = fromDateTimeInputValue(form.finishByValue);
    if (chosen === null) errors.push('Choose the time the print must finish by, or switch that option off.');
    else if (chosen <= startAt) errors.push('The finish-by time is before the print starts.');
    else finishBy = chosen;
  }

  if (errors.length > 0) return { ok: false, errors };

  const base = levels?.[form.level];
  // The contract has no switch for the auxiliary fan. Leaving it alone is expressed as
  // the same policy with that one cap removed.
  const level: EngineOptions['level'] =
    !form.limitAuxFan && base && base.auxFanMax !== null ? { ...base, auxFanMax: null } : form.level;

  const options: EngineOptions = {
    level,
    startAt,
    utcOffsetMinutes: runtimeUtcOffset(startAt),
    marginMinutes: MARGIN_MINUTES,
    protectSurface: form.protectSurface,
  };
  if (quietHours !== null) options.quietHours = quietHours;
  if (finishBy !== undefined) options.finishBy = finishBy;
  if (form.abTest) options.abTest = { blockSeconds: form.abBlockSeconds };

  return {
    ok: true,
    options,
    submitted: {
      quietHours,
      marginMinutes: MARGIN_MINUTES,
      protectSurface: form.protectSurface,
      abBlockSeconds: form.abTest ? form.abBlockSeconds : null,
      signature: formSignature(form),
    },
  };
}

/** True when a file name looks like something the engine can open. */
export function acceptsFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith('.gcode') || lower.endsWith('.3mf');
}
