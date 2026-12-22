import { useMemo, useState } from 'react';
import { Tooltip } from '../../charts/ChartFrame';
import { formatClock, formatClockTick, formatClockWithDay, formatDuration } from '../../lib/format';
import { useWidth } from '../../lib/hooks';
import { clockTicks } from '../../lib/scale';
import { freeStarts, START_STEP, type StartChoice } from './starts';

interface StartStripProps {
  choices: readonly StartChoice[];
  startAt: number;
  utcOffsetMinutes: number;
  /** Colour key of the level. */
  swatch: string;
  onStart: (at: number) => void;
}

const HEIGHT = 64;
const FOOT = 24;
const LEAST = 3;

/** Every start of the next day with the time it adds: the low places are the good ones. */
export function StartStrip({ choices, startAt, utcOffsetMinutes: offset, swatch, onStart }: StartStripProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const free = useMemo(() => freeStarts(choices), [choices]);
  const [first] = choices;
  if (!first) return null;
  const step = width / choices.length;
  const span = choices.length * START_STEP * 60_000;
  const x = (at: number): number => ((at - first.at) / span) * width;
  const most = Math.max(60, ...choices.map((choice) => choice.added));
  const clock = (at: number): string => formatClock(at, offset);
  const now = choices.findIndex(({ at }) => startAt < at + (START_STEP * 60_000) / 2);
  const shown = active === null ? undefined : choices[active];

  const sentence =
    free.length === 0
      ? 'Every start of the next day runs into your quiet hours.'
      : free.length === 1 && free[0]?.from === first.at && free[0].to === choices[choices.length - 1]?.at
        ? 'No start of the next day adds any time.'
        : `No time is added when you start ${free.map(({ from, to }) => (from === to ? `at ${clock(from)}` : from === first.at ? `by ${clock(to)}` : `from ${clock(from)} to ${clock(to)}`)).join(' or ')}.`;

  return (
    <div className="starts">
      <p>{sentence}</p>
      <div ref={ref} className="chart starts__plot" onPointerLeave={() => setActive(null)}>
        {width > 0 ? (
          <svg width={width} height={HEIGHT + FOOT} role="img" aria-label={`Minutes added by start time. ${sentence}`}>
            {choices.map((choice, i) => {
              const high = Math.max(LEAST, (choice.added / most) * HEIGHT);
              return (
                <rect
                  key={choice.at}
                  className={`starts__bar${i === active || i === now ? ' is-here' : ''} level-fill--${choice.added > 0 ? swatch : 'normal'}`}
                  x={x(choice.at)}
                  y={HEIGHT - high}
                  width={Math.max(1, step - 1.5)}
                  height={high}
                />
              );
            })}
            {clockTicks(first.at, first.at + span, offset, Math.max(2, width / 76))
              .filter(({ at }) => x(at) > 20 && x(at) < width - 20)
              .map(({ at }) => (
                <text key={at} className="tick-label" x={x(at)} y={HEIGHT + 18} textAnchor="middle">
                  {formatClockTick(at, offset)}
                </text>
              ))}
            {choices.map((choice, i) => (
              <rect key={`hit-${choice.at}`} className="hit-area starts__hit" x={x(choice.at)} y={0} width={step} height={HEIGHT + FOOT} onPointerEnter={() => setActive(i)} onClick={() => onStart(choice.at)} />
            ))}
          </svg>
        ) : null}
        {shown ? (
          <Tooltip x={x(shown.at) + step / 2} y={HEIGHT + FOOT} chartWidth={width}>
            <p className="chart-tooltip__title">Start {formatClockWithDay(shown.at, first.at, offset)}</p>
            <p className="chart-tooltip__row">
              <strong>{shown.added > 0 ? `+${formatDuration(shown.added)}` : 'No time added'}</strong>
              <span>
                done {formatClockWithDay(shown.done, first.at, offset)}
                {shown.late ? ', too late' : ''}
              </span>
            </p>
          </Tooltip>
        ) : null}
      </div>
    </div>
  );
}
