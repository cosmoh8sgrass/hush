import { useId } from 'react';

/** One of a few, as a row of segments under its question. */
export function Choice<T extends string | number>({ question, options, value, onChange }: { question: string; options: readonly { value: T; label: string }[]; value: T; onChange: (value: T) => void }) {
  const name = useId();
  return (
    <div className="hm-choice">
      <p id={name}>{question}</p>
      <fieldset className="segments" aria-labelledby={name}>
        {options.map((option) => (
          <label key={option.value}>
            <input className="sr-only" type="radio" name={name} checked={value === option.value} onChange={() => onChange(option.value)} />
            <span>{option.label}</span>
          </label>
        ))}
      </fieldset>
    </div>
  );
}
