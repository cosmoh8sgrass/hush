import { useId } from 'react';
import { LEVELS } from '@u1-hush/core';
import { LIMIT_RANGES, type LimitName, type OwnLimits } from '@u1-hush/printer';
import { formatNumber } from '../lib/format';
import { nightLevelName } from './nightLevels';

interface Row {
  name: LimitName;
  label: string;
  hint: string;
  min: number;
  /** The end of the slider, where Hush holds nothing down. */
  max: number;
  step: number;
}

/** The ends are what the stock Snapmaker profiles ask for, so the last stop limits nothing. */
const ROWS: readonly Row[] = [
  { name: 'velocity', label: 'Top speed', hint: 'Travel and print moves alike: the firmware has one limit for both', min: LIMIT_RANGES.velocity.min, max: 500, step: 10 },
  { name: 'accel', label: 'Acceleration', hint: 'How hard the toolhead starts and stops: most of the knocking', min: 1000, max: 10_000, step: 250 },
  { name: 'cover_fan', label: 'Top cover fan', hint: 'The printer still turns it up when the chamber gets warm', min: 0, max: 60, step: 5 },
];

const { travelSpeed, accel, coverFanMax } = LEVELS.night;
export const FIRST_OWN: OwnLimits = {
  base: 'night',
  velocity: Math.max(travelSpeed ?? 500, LIMIT_RANGES.velocity.min),
  accel: accel ?? 10_000,
  cover_fan: Math.round((coverFanMax ?? 1) * 100),
};

function text(value: number, row: Row): string {
  if (value >= row.max) return 'as sliced';
  if (LIMIT_RANGES[row.name].unit === '%') return value === 0 ? 'off' : `${value} %`;
  return `${formatNumber(value)} ${LIMIT_RANGES[row.name].unit}`;
}

/** The numbers behind the level called Own. */
export function OwnNumbers({ own, onChange }: { own: OwnLimits; onChange: (own: OwnLimits) => void }) {
  const id = useId();
  return (
    <fieldset className="own-numbers">
      <legend>Your own limits</legend>
      <div className="own-limits__rows">
        {ROWS.map((row) => {
          const value = Math.min(row.max, own[row.name] ?? row.max);
          return (
            <label key={row.name} className="own-limits__row">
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
                aria-describedby={`${id}-${row.name}`}
                onChange={(event) => {
                  const to = Number(event.currentTarget.value);
                  onChange({ ...own, [row.name]: to >= row.max ? LIMIT_RANGES[row.name].max : to });
                }}
              />
              <span className="own-limits__hint" id={`${id}-${row.name}`}>
                {row.hint}
              </span>
            </label>
          );
        })}
      </div>
      <p className="muted small">Corners and the bed follow {nightLevelName(own.base)}.</p>
    </fieldset>
  );
}
