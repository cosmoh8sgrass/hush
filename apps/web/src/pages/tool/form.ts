import type { QuietWindow } from '@u1-hush/core';
import type { EngineOptions, QuietLevelId } from '../../engine';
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
  /** Null until the owner touches the switch; the timing then decides (see `protectsSurface`). */
  protectSurface: boolean | null;
  limitAuxFan: boolean;
  limitCoverFan: boolean;
  abTest: boolean;
}

export const DEFAULT_WINDOW: QuietWindow = { start: '22:00', end: '07:00' };

export function defaultForm(): FormState {
  return {
    level: 'night',
    when: 'whole',
    windows: [{ ...DEFAULT_WINDOW }],
    startMode: 'now',
    startValue: '',
    finishByOn: false,
    finishByValue: '',
    protectSurface: null,
    limitAuxFan: true,
    limitCoverFan: true,
    abTest: false,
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

export type BuildResult =
  | { ok: true; options: EngineOptions }
  | { ok: false; errors: string[] };

export const MARGIN_MINUTES = 10;

/** Turn the form into engine options, or say what is missing. */
export function buildOptions(form: FormState, now: number): BuildResult {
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

  const options: EngineOptions = {
    level: form.level,
    startAt,
    utcOffsetMinutes: runtimeUtcOffset(startAt),
    marginMinutes: MARGIN_MINUTES,
    // Always sent, so the file is made with exactly what the switch showed.
    protectSurface: protectsSurface(form),
    limitAuxFan: form.limitAuxFan,
    limitCoverFan: form.limitCoverFan,
  };
  if (quietHours !== null) options.quietHours = quietHours;
  if (finishBy !== undefined) options.finishBy = finishBy;
  if (form.abTest) options.abTest = true;

  return { ok: true, options };
}

/** True when a file name looks like something the engine can open. */
export function acceptsFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith('.gcode') || lower.endsWith('.3mf');
}
