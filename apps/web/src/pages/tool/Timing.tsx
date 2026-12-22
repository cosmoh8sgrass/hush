import type { Preview } from '@u1-hush/core';
import { useId, useMemo, useState, type ReactNode } from 'react';
import { CloseIcon, PlusIcon } from '../../components/icons';
import type { EngineOptions } from '../../engine';
import type { QuietLevelId } from '../../engine';
import { formatClock, runtimeUtcOffset, toDateTimeInputValue } from '../../lib/format';
import { levelKey, levelName, QUIET_LEVELS } from '../../lib/levels';
import type { LevelPreviews } from './answer';
import { MARGIN_MINUTES, type FormState, type LevelPick } from './form';
import type { Patch } from './Options';
import { START_STEP, startChoices } from './starts';
import { StartStrip } from './StartStrip';
import { Timeline } from './Timeline';

const MOST_WINDOWS = 4;

interface TimingProps {
  form: FormState;
  patch: Patch;
  options: EngineOptions;
  previews: LevelPreviews;
  preview: Preview | null;
  sliced: number | null;
  now: number;
  held: boolean;
  onHold: (held: boolean) => void;
  /** Latest start with which nothing is slowed, when there still is one. */
  fullSpeedAt: number | null;
  /** What the plan would be with another start. */
  planAt: (startAt: number) => Preview | null;
}

const startPatch = (at: number | null): Partial<FormState> => (at === null ? { startMode: 'now' } : { startMode: 'at', startValue: toDateTimeInputValue(at) });

interface TimingFieldsProps extends Pick<TimingProps, 'form' | 'patch' | 'options' | 'now'> {
  /** Between when and which hours. */
  clock?: ReactNode;
  /** Below the hours. */
  children?: ReactNode;
}

/** When the print runs and when it must be quiet, as fields for exact minutes. */
export function TimingFields({ form, patch, options, now, clock, children }: TimingFieldsProps) {
  const name = useId();
  const startAt = (at: number | null): void => patch(startPatch(at));
  const setWindow = (index: number, change: Partial<FormState['windows'][number]>): void =>
    patch({ windows: form.windows.map((window, i) => (i === index ? { ...window, ...change } : window)) });
  const hours = form.when === 'hours' && !form.abTest;

  return (
    <section className="timing" aria-label="When">
      <div className="timing__head">
        <fieldset className="segments">
          <legend className="sr-only">When to be quiet</legend>
          {(['whole', 'hours'] as const).map((when) => (
            <label key={when}>
              <input className="sr-only" type="radio" name={`${name}-when`} checked={form.when === when} disabled={form.abTest} onChange={() => patch({ when })} />
              <span>{when === 'whole' ? 'The whole print' : 'Only in quiet hours'}</span>
            </label>
          ))}
        </fieldset>
        <div className="timing__start">
          <fieldset className="segments">
            <legend>Starts</legend>
            <label>
              <input className="sr-only" type="radio" name={`${name}-start`} checked={form.startMode === 'now'} onChange={() => startAt(null)} />
              <span>Now</span>
            </label>
            <label>
              <input className="sr-only" type="radio" name={`${name}-start`} checked={form.startMode === 'at'} onChange={() => startAt(options.startAt ?? now)} />
              <span>Later</span>
            </label>
          </fieldset>
          {form.startMode === 'at' ? (
            <input type="datetime-local" aria-label="Start date and time" value={form.startValue} onChange={(event) => patch({ startValue: event.target.value })} />
          ) : null}
        </div>
      </div>

      {clock}
      {form.abTest ? <p className="timing__note">A/B test mode is on: normal and quiet take turns for the whole print, so quiet hours are not used.</p> : null}
      {hours ? (
        <div className="timing__windows">
          {form.windows.map((window, i) => (
            <div className="timing__window" key={i} role="group" aria-label={form.windows.length > 1 ? `Quiet hours ${i + 1}` : 'Quiet hours'}>
              <span>Quiet from</span>
              <input type="time" aria-label="From" value={window.start} onChange={(event) => setWindow(i, { start: event.target.value })} />
              <span>to</span>
              <input type="time" aria-label="To" value={window.end} onChange={(event) => setWindow(i, { end: event.target.value })} />
              {form.windows.length > 1 ? (
                <select aria-label="Level for these hours" value={window.level ?? ''} onChange={(event) => setWindow(i, { level: (event.target.value || undefined) as QuietLevelId | undefined })}>
                  <option value="">{levelName(form.level)}, as picked</option>
                  {QUIET_LEVELS.map((id) => (
                    <option key={id} value={id}>
                      {levelName(id)}
                    </option>
                  ))}
                </select>
              ) : null}
              {form.windows.length > 1 ? (
                <button type="button" className="icon-button" aria-label={`Remove quiet hours ${i + 1}`} onClick={() => patch({ windows: form.windows.filter((_, j) => j !== i) })}>
                  <CloseIcon size={18} />
                </button>
              ) : null}
            </div>
          ))}
          {form.windows.length < MOST_WINDOWS ? (
            <button type="button" className="button button--quiet button--small" onClick={() => patch({ windows: withNextWindow(form) })}>
              <PlusIcon size={16} /> Add quiet hours
            </button>
          ) : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/** The fields, and a clock with the print on it to drag. */
export function Timing({ form, patch, options, previews, preview, sliced, now, held, onHold, fullSpeedAt, planAt }: TimingProps) {
  const startAt = (at: number | null): void => patch(startPatch(at));
  const hours = form.when === 'hours' && !form.abTest;
  const clock = (
    <Timeline
      previews={previews}
      level={form.level}
      preview={preview}
      sliced={sliced}
      options={options}
      now={now}
      startsNow={form.startMode === 'now'}
      windows={options.quietHours ?? NONE}
      held={held}
      onHold={onHold}
      onLevel={(level: LevelPick) => patch({ level })}
      onStart={startAt}
      onWindows={(hours) => patch({ windows: form.windows.map((window, i) => ({ ...window, ...hours[i] })) })}
      onFinishBy={(at) => patch({ finishByValue: toDateTimeInputValue(at) })}
    />
  );
  return (
    <TimingFields form={form} patch={patch} options={options} now={now} clock={clock}>
      {hours && fullSpeedAt === null ? <p className="timing__note">Drag the white bars to try another start or other hours. Quiet begins {MARGIN_MINUTES} minutes early and ends {MARGIN_MINUTES} minutes late, in case the print runs off the plan.</p> : null}
      {fullSpeedAt !== null ? (
        <p className="timing__note">
          Start by {formatClock(fullSpeedAt, runtimeUtcOffset(fullSpeedAt))} and it is done before your quiet hours, at full speed.{' '}
          <button type="button" className="link-button" onClick={() => startAt(fullSpeedAt)}>
            Use that start
          </button>
        </p>
      ) : null}
      {hours ? <WhenToStart options={options} now={now} level={form.level} planAt={planAt} onStart={startAt} /> : null}
    </TimingFields>
  );
}

interface WhenToStartProps extends Pick<TimingProps, 'options' | 'now' | 'planAt'> {
  level: LevelPick;
  onStart: (at: number) => void;
}

function WhenToStart({ options, now, level, planAt, onStart }: WhenToStartProps) {
  const [open, setOpen] = useState(false);
  const offset = options.utcOffsetMinutes ?? 0;
  // A quarter of an hour is the step, so nothing changes in between.
  const quarter = Math.floor(now / (START_STEP * 60_000));
  const choices = useMemo(() => (open ? startChoices(planAt, now, offset) : null), [open, planAt, quarter, offset]);
  return (
    <details className="disclosure timing__starts" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>When is a good time to start?</summary>
      {choices ? <StartStrip choices={choices} startAt={options.startAt ?? now} utcOffsetMinutes={offset} swatch={levelKey(level)} onStart={onStart} /> : null}
    </details>
  );
}

/** The next hours an owner is likely to want: a softer evening before the night, then an afternoon nap. */
function withNextWindow({ windows, level }: FormState): FormState['windows'] {
  const night = windows[0];
  if (windows.length === 1 && night && night.start >= '20:00' && level !== 'evening') return [{ start: '19:00', end: night.start, level: 'evening' }, night];
  return [...windows, { start: '13:00', end: '15:00' }];
}

const NONE: NonNullable<EngineOptions['quietHours']> = [];
