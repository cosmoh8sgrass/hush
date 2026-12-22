import { clockOf, endOf, minuteOf, type NightSpan } from '@u1-hush/printer';
import { Handle } from '../components/Handle';
import { nightLevelName } from './nightLevels';

/** The strip runs from noon to noon, so that a night is one piece. */
const LEFT = 12 * 60;
const DAY = 24 * 60;
const SNAP = 15;
const TICKS = ['12:00', '18:00', '00:00', '06:00', '12:00'];

const minuteAt = (clock: string): number => endOf(clock) ?? 0;
const shareOf = (clock: string): number => ((minuteAt(clock) - LEFT + DAY) % DAY) / DAY;
const moved = (clock: string, by: number): string => clockOf(minuteAt(clock) + by);

interface NightStripProps {
  spans: readonly NightSpan[];
  onChange: (spans: NightSpan[]) => void;
}

/** One day with the night hours on it. Drag either end; the time fields below it are for exact minutes. */
export function NightStrip({ spans, onChange }: NightStripProps) {
  const at = (share: number): string => clockOf(LEFT + Math.round((share * DAY) / SNAP) * SNAP);

  /** Move one end. A span that begins where this one ends, or the other way round, moves with it. */
  const move = (index: number, side: 'start' | 'end', to: string): void => {
    const from = minuteAt((spans[index] as NightSpan)[side]) % DAY;
    const other = side === 'start' ? 'end' : 'start';
    const next = spans.map((span, i) => {
      if (i === index) return { ...span, [side]: to };
      return minuteAt(span[other]) % DAY === from ? { ...span, [other]: to } : span;
    });
    if (next.every((span) => minuteOf(span.start) !== endOf(span.end))) onChange(next);
  };

  return (
    <div className="night-strip">
      <span className="night-strip__moon" aria-hidden="true" />
      {spans.flatMap((span, index) => {
        const from = shareOf(span.start);
        // An end at noon sits at the right edge, not back at the left.
        const to = shareOf(span.end) || 1;
        // Hours that run over noon show as two pieces, one at each edge.
        const pieces: [number, number][] = from < to ? [[from, to]] : [[from, 1], [0, to]];
        return pieces.map(([a, b]) => (
          <span key={`${index}-${a}`} className={`night-strip__hours night-strip__hours--${span.level}`} style={{ left: `${a * 100}%`, width: `${(b - a) * 100}%` }}>
            <span>{nightLevelName(span.level)}</span>
          </span>
        ));
      })}
      {spans.flatMap((span, index) => [
        <Handle
          key={`${index}-start`}
          at={shareOf(span.start)}
          label={`${nightLevelName(span.level)} starts`}
          text={span.start}
          onDrag={(share) => move(index, 'start', at(share))}
          onStep={(steps) => move(index, 'start', moved(span.start, steps * SNAP))}
        />,
        <Handle
          key={`${index}-end`}
          at={shareOf(span.end) || 1}
          label={`${nightLevelName(span.level)} ends`}
          text={span.end}
          onDrag={(share) => move(index, 'end', at(share))}
          onStep={(steps) => move(index, 'end', moved(span.end, steps * SNAP))}
        />,
      ])}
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
