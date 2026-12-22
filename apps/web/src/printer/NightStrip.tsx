import { clockOf, minuteOf } from '@u1-hush/printer';
import { Handle } from '../components/Handle';

/** The strip runs from noon to noon, so that a night is one piece. */
const LEFT = 12 * 60;
const DAY = 24 * 60;
const SNAP = 15;
const TICKS = ['12:00', '18:00', '00:00', '06:00', '12:00'];

const shareOf = (clock: string): number => ((((minuteOf(clock) ?? 0) - LEFT + DAY) % DAY) / DAY);
const moved = (clock: string, by: number): string => clockOf((minuteOf(clock) ?? 0) + by);

interface NightStripProps {
  start: string;
  end: string;
  /** Goes in the quiet stretch. */
  label: string;
  onChange: (hours: { start: string; end: string }) => void;
}

/** One day with the night hours on it. Drag either end; the time fields beside it are for exact minutes. */
export function NightStrip({ start, end, label, onChange }: NightStripProps) {
  const from = shareOf(start);
  // An end at noon sits at the right edge, not back at the left.
  const to = shareOf(end) === 0 ? 1 : shareOf(end);
  // Hours that run over noon show as two pieces, one at each edge.
  const pieces = from < to ? [[from, to]] : [[from, 1], [0, to]];
  const at = (share: number): string => clockOf(LEFT + Math.round((share * DAY) / SNAP) * SNAP);
  const change = (next: { start: string; end: string }): void => {
    if (next.start !== next.end) onChange(next);
  };
  return (
    <div className="night-strip">
      <span className="night-strip__moon" aria-hidden="true" />
      {pieces.map(([a, b]) => (
        <span key={a} className="night-strip__hours" style={{ left: `${(a as number) * 100}%`, width: `${((b as number) - (a as number)) * 100}%` }}>
          <span>{label}</span>
        </span>
      ))}
      <Handle
        at={from}
        label="Night hours start"
        text={start}
        onDrag={(share) => change({ start: at(share), end })}
        onStep={(steps) => change({ start: moved(start, steps * SNAP), end })}
      />
      <Handle at={to} label="Night hours end" text={end} onDrag={(share) => change({ start, end: at(share) })} onStep={(steps) => change({ start, end: moved(end, steps * SNAP) })} />
      <div className="night-strip__ticks" aria-hidden="true">
        {TICKS.map((tick, i) => (
          <span key={i} style={{ left: `${(i / (TICKS.length - 1)) * 100}%` }}>
            {tick}
          </span>
        ))}
      </div>
    </div>
  );
}
