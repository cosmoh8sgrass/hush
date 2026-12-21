import { useId, type ReactNode } from 'react';

interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  /** One or two plain sentences under the label. */
  description?: ReactNode;
  disabled?: boolean;
  children?: ReactNode;
}

export function Switch({ checked, onChange, label, description, disabled, children }: SwitchProps) {
  const id = useId();
  return (
    <div className={`switch${disabled ? ' switch--disabled' : ''}`}>
      <input
        id={id}
        className="switch__input"
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        aria-describedby={description ? `${id}-d` : undefined}
        onChange={(event) => onChange(event.target.checked)}
      />
      <label htmlFor={id} className="switch__label">
        <span className="switch__track" aria-hidden="true">
          <span className="switch__thumb" />
        </span>
        <span className="switch__text">{label}</span>
      </label>
      {description ? (
        <p id={`${id}-d`} className="switch__description">
          {description}
        </p>
      ) : null}
      {children ? <div className="switch__extra">{children}</div> : null}
    </div>
  );
}
