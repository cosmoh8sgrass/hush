import { LEVELS, readBands, writeBands, type LimitChanges } from '@u1-hush/core';
import { useEffect, useId, useState } from 'react';
import { useLinkLanguage } from '../../i18n/language';
import { useWords, type ToolWords } from '../../i18n/tool';
import { LEVEL_LOOK } from '../../lib/levels';
import { modeLink } from '../../meter/modes';
import type { FormState } from './form';

type LimitKey = Exclude<keyof LimitChanges, 'avoidSpeeds'>;

interface Row {
  key: keyof ToolWords['own']['rows'] & LimitKey;
  min: number;
  /** The end of the slider, where the limit is off. */
  max: number;
  step: number;
  /** Fans are kept as shares of 1 and shown in per cent. */
  fan?: true;
}

/** The ends are the speeds the stock Snapmaker profiles print with, so the last stop limits nothing. */
const ROWS: readonly Row[] = [
  { key: 'travelSpeed', min: 100, max: 500, step: 10 },
  { key: 'printSpeed', min: 60, max: 300, step: 10 },
  { key: 'accel', min: 1000, max: 10_000, step: 250 },
  { key: 'auxFanMax', min: 0, max: 100, step: 5, fan: true },
  { key: 'coverFanMax', min: 0, max: 60, step: 5, fan: true },
  { key: 'partFanMax', min: 20, max: 100, step: 5, fan: true },
];

/** Long enough to go on dragging, short enough not to be noticed. */
const SETTLE_MS = 250;

function shown(value: number | null, row: Row): number {
  return value === null ? row.max : Math.min(row.max, row.fan ? Math.round(value * 100) : value);
}

function text(value: number, row: Row, { levels, format }: ToolWords): string {
  if (value >= row.max) return levels.asSliced;
  if (row.fan) return value === 0 ? levels.off : format.percent(value);
  return `${format.number(value)} ${row.key === 'accel' ? 'mm/s²' : 'mm/s'}`;
}

/** Sliders for an owner's own limits. They start at the numbers of the level picked before. */
export function OwnLimits({ own, onChange }: { own: FormState['own']; onChange: (own: FormState['own']) => void }) {
  const words = useWords();
  const { own: t, format } = words;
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
                <span>{t.rows[row.key].label}</span>
                <strong className="mono">{text(value, row, words)}</strong>
              </span>
              <input
                type="range"
                min={row.min}
                max={row.max}
                step={row.step}
                value={value}
                aria-valuetext={text(value, row, words)}
                aria-describedby={`${id}-${row.key}`}
                onChange={(event) => set(row, Number(event.currentTarget.value))}
              />
              <span className="own-limits__hint" id={`${id}-${row.key}`}>
                {t.rows[row.key].hint}
              </span>
            </label>
          );
        })}
        <Avoid bands={writeBands(draft.changes.avoidSpeeds ?? [])} onChange={(avoidSpeeds) => setDraft(({ changes, base }) => ({ base, changes: { ...changes, avoidSpeeds } }))} />
      </div>
      <p className="muted small">
        {t.follows(LEVEL_LOOK[draft.base].name)}{format.gap}
        {Object.keys(draft.changes).length > 0 ? (
          <button type="button" className="own-limits__reset" onClick={() => setDraft({ base: draft.base, changes: {} })}>
            {t.back(LEVEL_LOOK[draft.base].name)}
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
  const { own: t } = useWords();
  const langOf = useLinkLanguage();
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
        <span>{t.avoid}</span>
        <strong className="mono">{read === null ? '' : read.length === 0 ? t.avoidNone : 'mm/s'}</strong>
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
          <span className="own-limits__wrong">{t.avoidWrong}</span>
        ) : (
          t.avoidHint((words) => (
            <a href={modeLink('speeds')} hrefLang={langOf(modeLink('speeds'))}>
              {words}
            </a>
          ))
        )}
      </span>
    </div>
  );
}
