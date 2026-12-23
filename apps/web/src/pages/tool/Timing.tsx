import { clockOf, daysIn, dayWords, LONGEST_WAIT, minuteOf, type Preview, type QuietWindow } from '@u1-hush/core';
import { useId, useMemo, useState, type ReactNode } from 'react';
import { DayPicker } from '../../components/DayPicker';
import { CloseIcon, PlusIcon } from '../../components/icons';
import type { EngineOptions } from '../../engine';
import type { QuietLevelId } from '../../engine';
import { formatClock, formatClockWithDay, formatDuration, runtimeUtcOffset, toDateTimeInputValue } from '../../lib/format';
import { levelKey, levelName, QUIET_LEVELS } from '../../lib/levels';
import type { LevelPreviews } from './answer';
import { DEFAULT_WINDOW, MARGIN_MINUTES, waits, type FormState, type LevelPick } from './form';
import type { Patch } from './Options';
import { quietOver, START_STEP, startChoices } from './starts';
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
  const { windows, otherDays } = form;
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
      {form.startMode === 'at' && !form.abTest ? <WaitUntil form={form} patch={patch} startAt={options.startAt ?? now} now={now} /> : null}

      {clock}
      {form.abTest ? <p className="timing__note">A/B test mode is on: normal and quiet take turns for the whole print, so quiet hours are not used.</p> : null}
      {hours ? (
        <>
          <Windows
            windows={windows}
            onChange={(next) => patch({ windows: next })}
            level={form.level}
            name={otherDays ? dayWords(daysIn([otherDays], { days: null })) : null}
            least={1}
          >
            {otherDays ? null : (
              <button type="button" className="button button--quiet button--small" onClick={() => patch({ otherDays: { days: WEEKEND, windows: withLateEnd(windows) } })}>
                Other hours on some days
              </button>
            )}
          </Windows>
          {otherDays ? (
            <Windows windows={otherDays.windows} onChange={(next) => patch({ otherDays: { ...otherDays, windows: next } })} level={form.level} name={dayWords(otherDays.days)} least={0}>
              <button type="button" className="button button--quiet button--small" onClick={() => patch({ otherDays: null })}>
                Same as the other days
              </button>
              <DayPicker label="When they start on" days={otherDays.days} onChange={(days) => patch({ otherDays: { ...otherDays, days } })} />
            </Windows>
          ) : null}
        </>
      ) : null}
      {children}
    </section>
  );
}

interface WaitUntilProps extends Pick<TimingProps, 'form' | 'patch' | 'now'> {
  startAt: number;
}

/** Start pressed now for a print that begins later. */
function WaitUntil({ form, patch, startAt, now }: WaitUntilProps) {
  const at = formatClockWithDay(startAt, now, runtimeUtcOffset(startAt));
  const seconds = (startAt - now) / 1000;
  return (
    <div className="timing__wait">
      <label>
        <input type="checkbox" checked={form.wait} onChange={(event) => patch({ wait: event.target.checked })} /> Press start now, and let the printer wait
      </label>
      {form.wait && seconds > 0 && seconds <= LONGEST_WAIT ? (
        <p className="timing__note">
          It stands still with its heaters off for {formatDuration(seconds)} and begins at {at} by itself. Press start as soon as the file is on the printer: each minute later moves the print by a minute. Nobody is there when it begins, so
          clear the plate, check the filament and close the door first.
        </p>
      ) : null}
    </div>
  );
}

interface WindowsProps {
  windows: readonly QuietWindow[];
  onChange: (windows: QuietWindow[]) => void;
  level: LevelPick;
  /** The days these hours are for. Null when all days have the same. */
  name: string | null;
  /** How many hours have to stay. */
  least: number;
  children: ReactNode;
}

function Windows({ windows, onChange, level, name, least, children }: WindowsProps) {
  const set = (index: number, change: Partial<QuietWindow>): void => onChange(windows.map((window, i) => (i === index ? { ...window, ...change } : window)));
  const which = (i: number): string => `${name ? `, ${name}` : ''}${windows.length > 1 ? ` ${i + 1}` : ''}`;
  return (
    <div className="timing__windows">
      {name === null ? null : <p className="timing__days">{name === '' ? 'No day' : name}</p>}
      {windows.map((window, i) => (
        <div className="timing__window" key={i} role="group" aria-label={`Quiet hours${which(i)}`}>
          <span>Quiet from</span>
          <input type="time" aria-label="From" value={window.start} onChange={(event) => set(i, { start: event.target.value })} />
          <span>to</span>
          <input type="time" aria-label="To" value={window.end} onChange={(event) => set(i, { end: event.target.value })} />
          {windows.length > 1 || name !== null ? (
            <select aria-label="Level for these hours" value={window.level ?? ''} onChange={(event) => set(i, { level: (event.target.value || undefined) as QuietLevelId | undefined })}>
              <option value="">{levelName(level)}, as picked</option>
              {QUIET_LEVELS.map((id) => (
                <option key={id} value={id}>
                  {levelName(id)}
                </option>
              ))}
            </select>
          ) : null}
          {windows.length > least ? (
            <button type="button" className="icon-button" aria-label={`Remove quiet hours${which(i)}`} onClick={() => onChange(windows.filter((_, j) => j !== i))}>
              <CloseIcon size={18} />
            </button>
          ) : null}
        </div>
      ))}
      {windows.length === 0 ? <span className="timing__window">No quiet hours</span> : null}
      {windows.length < MOST_WINDOWS ? (
        <button type="button" className="button button--quiet button--small" onClick={() => onChange(withNextWindow(windows, level))}>
          <PlusIcon size={16} /> Add quiet hours
        </button>
      ) : null}
      {children}
    </div>
  );
}

/** Nights that start on Friday and Saturday. */
const WEEKEND = [4, 5];

/** The same hours with a morning two hours longer, which is what most people want at a weekend. */
function withLateEnd(windows: readonly QuietWindow[]): QuietWindow[] {
  return windows.map((window, i) => {
    const end = minuteOf(window.end);
    return i === windows.length - 1 && end !== null ? { ...window, end: clockOf(end + 120) } : { ...window };
  });
}

/** The fields, and a clock with the print on it to drag. */
export function Timing({ form, patch, options, previews, preview, sliced, now, held, onHold, fullSpeedAt, planAt }: TimingProps) {
  const startAt = (at: number | null): void => patch(startPatch(at));
  const hours = form.when === 'hours' && !form.abTest;
  const over = hours && !waits(form) ? quietOver(options) : null;
  const morning = over !== null && over > now && over - now <= LONGEST_WAIT * 1000 ? over : null;
  const clock = (
    <Timeline
      previews={previews}
      level={form.level}
      preview={preview}
      sliced={sliced}
      options={options}
      now={now}
      startsNow={form.startMode === 'now'}
      waiting={waits(form)}
      windows={options.quietHours ?? NONE}
      held={held}
      onHold={onHold}
      onLevel={(level: LevelPick) => patch({ level })}
      onStart={startAt}
      onWindows={(moved) => {
        const { windows, otherDays } = form;
        // Hours that no day is left for are not on the clock.
        const usual = otherDays?.days.length === 7 ? 0 : windows.length;
        patch({
          windows: windows.map((window, i) => ({ ...window, ...(i < usual ? moved[i] : {}) })),
          otherDays: otherDays && { ...otherDays, windows: otherDays.windows.map((window, i) => ({ ...window, ...moved[usual + i] })) },
        });
      }}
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
      {morning !== null ? (
        <p className="timing__note">
          The printer's own start routine is loud, and Hush cannot soften it. You can press start now and let the print begin at {formatClock(morning, runtimeUtcOffset(morning))}, when your quiet hours are over.{' '}
          <button type="button" className="link-button" onClick={() => patch({ ...startPatch(morning), wait: true })}>
            Let it wait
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
function withNextWindow(windows: readonly QuietWindow[], level: LevelPick): QuietWindow[] {
  const night = windows[0];
  if (!night) return [{ ...DEFAULT_WINDOW }];
  if (windows.length === 1 && night.start >= '20:00' && level !== 'evening') return [{ start: '19:00', end: night.start, level: 'evening' }, night];
  return [...windows, { start: '13:00', end: '15:00' }];
}

const NONE: NonNullable<EngineOptions['quietHours']> = [];
