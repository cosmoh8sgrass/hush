import { DAY_NAMES } from '@u1-hush/core';

/** Seven switches, one for each day of the week. 0 is Monday. */
export function DayPicker({ label, days, onChange }: { label: string; days: readonly number[]; onChange: (days: number[]) => void }) {
  return (
    <fieldset className="day-picker">
      <legend>{label}</legend>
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
