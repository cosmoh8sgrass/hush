import { useRef, type KeyboardEvent, type PointerEvent } from 'react';

interface HandleProps {
  /** Where it stands on its track, 0 to 1 from the left. */
  at: number;
  label: string;
  /** What a screen reader says for the value, "22:00". */
  text: string;
  className?: string;
  disabled?: boolean;
  /** The pointer's place on the track, 0 to 1. */
  onDrag: (at: number) => void;
  /** Arrow keys: one small step, with Page Up and Page Down four of them. */
  onStep: (steps: number) => void;
  onDone?: () => void;
}

const KEYS: Record<string, number> = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -4, PageUp: 4 };

/**
 * A handle on a horizontal track, for a finger, a mouse or the keyboard. Its track is the nearest
 * positioned parent.
 */
export function Handle({ at, label, text, className = '', disabled = false, onDrag, onStep, onDone }: HandleProps) {
  const held = useRef(false);

  const move = (event: PointerEvent<HTMLDivElement>): void => {
    if (!held.current) return;
    const track = (event.currentTarget.offsetParent as HTMLElement).getBoundingClientRect();
    onDrag(Math.min(1, Math.max(0, (event.clientX - track.left) / track.width)));
  };
  const release = (): void => {
    if (!held.current) return;
    held.current = false;
    onDone?.();
  };

  return (
    <div
      className={`handle ${className}`}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(at * 100)}
      aria-valuetext={text}
      aria-disabled={disabled}
      style={{ left: `${at * 100}%` }}
      onPointerDown={(event) => {
        if (disabled || event.button !== 0) return;
        held.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={release}
      onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
        const steps = KEYS[event.key];
        if (disabled || steps === undefined) return;
        event.preventDefault();
        onStep(steps);
        onDone?.();
      }}
    >
      <span className="handle__grip" aria-hidden="true" />
    </div>
  );
}
