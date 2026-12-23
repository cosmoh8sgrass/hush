import { LEVELS, readBands, writeBands, type LimitChanges } from '@u1-hush/core';
import { useEffect, useId, useState } from 'react';
import { formatNumber } from '../../lib/format';
import { LEVEL_LOOK } from '../../lib/levels';
import { modeLink } from '../../meter/modes';
import type { FormState } from './form';

type LimitKey = Exclude<keyof LimitChanges, 'avoidSpeeds'>;

interface Row {
  key: LimitKey;
  label: string;
  hint: string;
  min: number;
  /** The end of the slider, where the limit is off. */
  max: number;
  step: number;
  /** Fans are kept as shares of 1 and shown in per cent. */
  fan?: true;
}

/** The ends are the speeds the stock Snapmaker profiles print with, so the last stop limits nothing. */
const ROWS: readonly Row[] = [
  { key: 'travelSpeed', label: 'Travel speed', hint: 'Moves between lines, and the trips to the tool dock', min: 100, max: 500, step: 10 },
  { key: 'printSpeed', label: 'Print speed', hint: 'Moves that lay down plastic', min: 60, max: 300, step: 10 },
  { key: 'accel', label: 'Acceleration', hint: 'How hard the toolhead starts and stops: most of the knocking', min: 1000, max: 10_000, step: 250 },
  { key: 'auxFanMax', label: 'Auxiliary fan', hint: 'The fan at the side of the chamber', min: 0, max: 100, step: 5, fan: true },
  { key: 'coverFanMax', label: 'Top cover fan', hint: 'The printer still turns it up when the chamber gets warm', min: 0, max: 60, step: 5, fan: true },
  { key: 'partFanMax', label: 'Part fan', hint: 'It cools the print: lower it only if overhangs may suffer', min: 20, max: 100, step: 5, fan: true },
];

/** Long enough to go on dragging, short enough not to be noticed. */
const SETTLE_MS = 250;

function shown(value: number | null, row: Row): number {
  return value === null ? row.max : Math.min(row.max, row.fan ? Math.round(value * 100) : value);
}

function text(value: number, row: Row): string {
  if (value >= row.max) return 'as sliced';
  if (row.fan) return value === 0 ? 'off' : `${value} %`;
  return `${formatNumber(value)} ${row.key === 'accel' ? 'mm/s²' : 'mm/s'}`;
}

/** Sliders for an owner's own limits. They start at the numbers of the level picked before. */
export function OwnLimits({ own, onChange }: { own: FormState['own']; onChange: (own: FormState['own']) => void }) {
  const [draft, setDraft] = useState(own);
  const base = LEVELS[draft.base];
  const id = useId();

  useEffect(() => {
    if (draft === own) return;
    const timer = setTimeout(() => onChange(draft), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [draft, own, onChange]);

  const set = (row: Row, to: number): void => {
    const value = to >= row.max ? null : row.fan ? to / 100 : to;
    setDraft(({ changes, ...rest }) => ({ ...rest, changes: { ...changes, [row.key]: value } }));
  };

  return (
    <div className="own-limits">
      <div className="own-limits__rows">
        {ROWS.map((row) => {
          const changed = draft.changes[row.key];
          const value = shown(changed === undefined ? base[row.key] : changed, row);
          return (
            <label key={row.key} className="own-limits__row">
              <span className="own-limits__head">
                <span>{row.label}</span>
                <strong className="mono">{text(value, row)}</strong>
              </span>
              <input
                type="range"
                min={row.min}
                max={row.max}
                step={row.step}
                value={value}
                aria-valuetext={text(value, row)}
                aria-describedby={`${id}-${row.key}`}
                onChange={(event) => set(row, Number(event.currentTarget.value))}
              />
              <span className="own-limits__hint" id={`${id}-${row.key}`}>
                {row.hint}
              </span>
            </label>
          );
        })}
        <Avoid bands={writeBands(draft.changes.avoidSpeeds ?? [])} onChange={(avoidSpeeds) => setDraft(({ changes, base }) => ({ base, changes: { ...changes, avoidSpeeds } }))} />
      </div>
      <p className="muted small">
        Corners and Z moves follow {LEVEL_LOOK[draft.base].name}.{' '}
        {Object.keys(draft.changes).length > 0 ? (
          <button type="button" className="own-limits__reset" onClick={() => setDraft({ base: draft.base, changes: {} })}>
            Back to the numbers of {LEVEL_LOOK[draft.base].name}
          </button>
        ) : null}
      </p>
    </div>
  );
}

type Bands = NonNullable<LimitChanges['avoidSpeeds']>;

const readTyped = (text: string): Bands | null => (text.trim() === '' ? [] : readBands(text));

/** Speeds the owner's printer is loud at, as text: most have one range or none. */
function Avoid({ bands, onChange }: { bands: string; onChange: (bands: Bands) => void }) {
  const shown = bands.replaceAll(',', ', ');
  const [typed, setTyped] = useState(shown);
  const id = useId();
  const read = readTyped(typed);
  // Set from elsewhere: a link, or back to the numbers of the level. What is typed here stays as it is typed.
  useEffect(() => {
    setTyped((now) => (writeBands(readTyped(now) ?? []) === bands ? now : shown));
  }, [bands, shown]);
  return (
    <div className="own-limits__row">
      <label className="own-limits__head" htmlFor={id}>
        <span>Speeds to avoid</span>
        <strong className="mono">{read === null ? '' : read.length === 0 ? 'none' : 'mm/s'}</strong>
      </label>
      <input
        id={id}
        className="own-limits__text"
        type="text"
        inputMode="text"
        autoComplete="off"
        placeholder="120-180"
        value={typed}
        aria-invalid={read === null}
        aria-describedby={`${id}-hint`}
        onChange={(event) => {
          const text = event.currentTarget.value;
          setTyped(text);
          const now = readTyped(text);
          if (now) onChange(now);
        }}
      />
      <span className="own-limits__hint" id={`${id}-hint`}>
        {read === null ? (
          <span className="own-limits__wrong">Write the slower speed first, like 120-180. Up to 500.</span>
        ) : (
          <>
            Where your printer is loud. Moves that would run in between run at the slower end. The <a href={modeLink('speeds')}>speed check</a> finds them.
          </>
        )}
      </span>
    </div>
  );
}
