import { useId } from 'react';
import { DAY_NAMES, clockOf, dayWords, daysIn, minuteOf, type NightDays, type NightSchedule, type NightSpan } from '@u1-hush/printer';
import { NIGHT_LEVELS, nightLevelName } from './nightLevels';
import { NightStrip } from './NightStrip';

const FIRST: NightSpan = { start: '22:00', end: '07:00', level: 'night' };
export const FIRST_HOURS: NightSchedule = [{ days: null, spans: [FIRST] }];

const later = (clock: string, minutes: number): string => clockOf((minuteOf(clock) ?? 0) + minutes);

/** Midnight to midnight is the whole day, which the rest of Hush writes as 00:00 to 24:00. */
const whole = (span: NightSpan): NightSpan => {
  const end = span.end === '24:00' ? '00:00' : span.end;
  return { ...span, end: span.start === '00:00' && end === '00:00' ? '24:00' : end };
};

/** The schedule of a printer as the picker shows it: with a place for the days it says nothing about. */
export function toPick(schedule: NightSchedule): NightSchedule {
  const plain = schedule.map((entry) => ({ ...entry, spans: entry.spans.map(whole) }));
  if (plain[0]?.days === null) return plain;
  return daysIn([{ days: null, spans: [] }, ...plain], { days: null, spans: [] }).length > 0 ? [{ days: null, spans: [] }, ...plain] : plain;
}

function SpanRow({ span, onChange, onRemove }: { span: NightSpan; onChange: (span: NightSpan) => void; onRemove: (() => void) | null }) {
  const name = useId();
  return (
    <div className="night-hours__fields">
      <label className="field">
        <span className="field__label">Quiet from</span>
        <input type="time" value={span.start} onChange={(e) => onChange(whole({ ...span, start: e.target.value }))} />
      </label>
      <label className="field">
        <span className="field__label">until</span>
        <input type="time" value={span.end === '24:00' ? '00:00' : span.end} onChange={(e) => onChange(whole({ ...span, end: e.target.value }))} />
      </label>
      <fieldset className="segments">
        <legend className="sr-only">How quiet</legend>
        {NIGHT_LEVELS.map((id) => (
          <label key={id}>
            <input className="sr-only" type="radio" name={name} checked={span.level === id} onChange={() => onChange({ ...span, level: id })} />
            <span>{nightLevelName(id)}</span>
          </label>
        ))}
      </fieldset>
      {onRemove ? (
        <button type="button" className="button button--small night-hours__remove" onClick={onRemove}>
          Remove<span className="sr-only"> the hours from {span.start} to {span.end}</span>
        </button>
      ) : null}
    </div>
  );
}

function DayPicker({ days, onChange }: { days: readonly number[]; onChange: (days: number[]) => void }) {
  return (
    <fieldset className="night-days">
      <legend>On nights that start on</legend>
      {DAY_NAMES.map((name, day) => (
        <label key={name}>
          <input
            className="sr-only"
            type="checkbox"
            checked={days.includes(day)}
            onChange={(e) => onChange(e.target.checked ? [...days, day].sort((a, b) => a - b) : days.filter((other) => other !== day))}
          />
          <span>{name}</span>
        </label>
      ))}
    </fieldset>
  );
}

interface EntryProps {
  entry: NightDays;
  /** The days it stands for. */
  days: readonly number[];
  /** It is the only one, so it needs no words for its days and keeps at least one span. */
  only: boolean;
  onChange: (entry: NightDays) => void;
  onRemove: () => void;
}

function Entry({ entry, days, only, onChange, onRemove }: EntryProps) {
  const { spans } = entry;
  const put = (next: readonly NightSpan[]): void => onChange({ ...entry, spans: next });
  const add = (): void => {
    const [first] = spans;
    // Most people who want two spans want a mild one for the hours before bedtime.
    put(first ? [{ start: later(first.start, -180), end: first.start, level: 'evening' }, ...spans] : [FIRST]);
  };
  return (
    <div className="night-hours__panel on-night">
      {only ? null : (
        <div className="night-hours__days">
          {entry.days === null ? <p>{dayWords(days).replace(/^e/, 'E')}</p> : <DayPicker days={entry.days} onChange={(next) => onChange({ ...entry, days: next })} />}
          {entry.days === null ? null : (
            <button type="button" className="button button--small" onClick={onRemove}>
              Same as the other days
            </button>
          )}
        </div>
      )}
      <NightStrip spans={spans} onChange={put} />
      {spans.length === 0 ? <p className="night-hours__none">No night hours on these days.</p> : null}
      {spans.map((span, i) => (
        <SpanRow
          key={i}
          span={span}
          onChange={(next) => put(spans.map((other, j) => (i === j ? next : other)))}
          onRemove={only && spans.length === 1 ? null : () => put(spans.filter((_, j) => i !== j))}
        />
      ))}
      <div className="night-hours__more">
        <button type="button" className="button button--small" onClick={add}>
          {spans.length === 0 ? 'Add night hours' : 'Add hours with another level'}
        </button>
      </div>
    </div>
  );
}

/** Set the hours. The same panel on the hosted page and in local mode. */
export function NightPicker({ schedule, onChange }: { schedule: NightSchedule; onChange: (schedule: NightSchedule) => void }) {
  const free = daysIn([...schedule, { days: null, spans: [] }], { days: null, spans: [] });
  const addDays = (): void => {
    const weekend = [4, 5].filter((day) => free.includes(day));
    const usual = schedule.find((entry) => entry.days === null)?.spans ?? [];
    // The last span ends two hours later: a late start is what most weekends are for.
    const spans = usual.length === 0 ? [FIRST] : usual.map((span, i) => (i === usual.length - 1 ? whole({ ...span, end: later(span.end, 120) }) : span));
    onChange([...schedule, { days: weekend.length > 0 ? weekend : free.slice(0, 1), spans }]);
  };
  return (
    <div className="night-hours__picker">
      {schedule.map((entry, i) => (
        <Entry
          key={i}
          entry={entry}
          days={daysIn(schedule, entry)}
          only={schedule.length === 1 && entry.days === null}
          onChange={(next) => onChange(schedule.map((other, j) => (i === j ? next : other)))}
          onRemove={() => onChange(toPick(schedule.filter((_, j) => i !== j)))}
        />
      ))}
      {free.length > 0 ? (
        <button type="button" className="button button--small night-hours__add-days" onClick={addDays}>
          Other hours on some days
        </button>
      ) : null}
    </div>
  );
}
