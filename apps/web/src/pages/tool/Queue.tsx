import { bestQueue, MOST_QUEUED, queueAsGiven, queueCalendar, startOf, type QueuedPrint, type StartsOf } from '@u1-hush/core';
import { useEffect, useMemo, useState } from 'react';
import { BellIcon } from '../../components/icons';
import type { EngineOptions } from '../../engine';
import { useWords } from '../../i18n/tool';
import { saveCalendar } from '../../lib/download';
import { plateFileName } from '../../lib/format';
import { useWidth } from '../../lib/hooks';
import { clockTicks } from '../../lib/scale';
import { windowOccurrences } from '../../lib/timeline';
import { previewOf } from './answer';
import type { Row } from './useMany';

/** From the end of one print to the start of the next, when somebody is up. */
const CHANGE_MINUTES = 15;
const SAME_MS = 60_000;
const ROUND = 5 * 60_000;

interface QueueItem {
  row: Row;
  startsAt: StartsOf;
}

/** Prints that can be put in order: their times are known, and a file holds one print. */
function queueable(rows: readonly Row[], options: EngineOptions): QueueItem[] {
  const { quietHours = [], utcOffsetMinutes = 0, marginMinutes = 0 } = options;
  return rows.flatMap((row) => {
    const [plate, ...others] = Object.keys(row.times);
    if (!row.run || plate === undefined || others.length > 0) return [];
    const lead = row.times[plate]?.lead ?? 0;
    if (!previewOf(row.times, plate, options)) return [];
    const startsAt: StartsOf = (startAt) => {
      const preview = previewOf(row.times, plate, { ...options, startAt });
      if (!preview) throw new Error(`The times of ${row.file.name} are not known.`);
      return startOf(preview, lead, startAt, { quietHours, utcOffsetMinutes, marginMinutes });
    };
    return [{ row, startsAt }];
  });
}

interface Plan {
  items: QueueItem[];
  queue: QueuedPrint[];
  /** When the last print is done in the order the files are in. */
  given: number;
}

interface QueueProps {
  /** In the order they were given. */
  rows: readonly Row[];
  options: EngineOptions;
  /** Swatch of the level. */
  swatch: string;
  /** The starts the files are made for, by their keys, or null while they are all made for one start. */
  starts: ReadonlyMap<string, number> | null;
  onStarts: (starts: ReadonlyMap<string, number> | null) => void;
}

/** Which print first: the order in which everything is done soonest, with nobody at the printer in the quiet hours. */
export function Queue({ rows, options, swatch, starts, onStarts }: QueueProps) {
  const { queue: t, calendar, format } = useWords();
  const from = Math.ceil((options.startAt ?? 0) / ROUND) * ROUND;
  const [plan, setPlan] = useState<Plan | null>(null);
  const items = useMemo(() => queueable(rows, options), [rows, options]);
  const { quietHours = [], utcOffsetMinutes = 0 } = options;
  // Worked out after the page is drawn: a dozen prints take a moment.
  const hours = JSON.stringify(quietHours);
  const known = items.map(({ row }) => row.key).join();
  useEffect(() => {
    if (starts || items.length < 2 || items.length > MOST_QUEUED) return;
    const timer = setTimeout(() => {
      const setting = { from, quietHours, utcOffsetMinutes, changeMinutes: CHANGE_MINUTES };
      const each = items.map(({ startsAt }) => startsAt);
      setPlan({ items, queue: bestQueue(each, setting), given: queueAsGiven(each, setting).at(-1)?.finish ?? 0 });
    });
    return () => clearTimeout(timer);
  }, [starts, known, hours, from, JSON.stringify({ ...options, startAt: 0 })]);

  if (items.length > MOST_QUEUED) return <p className="muted">{t.most(MOST_QUEUED)}</p>;
  if (!plan) return null;
  const { queue, given } = plan;
  const last = queue.at(-1);
  if (!last) return null;
  const clock = (at: number): string => format.clockWithDay(at, from, utcOffsetMinutes);
  const sooner = given - last.finish;
  const nameOf = (print: QueuedPrint): string => plan.items[print.index]?.row.file.name ?? '';
  const remind = (): void => {
    const short = (print: QueuedPrint): string => plateFileName(nameOf(print), '', 1).replace(/\.gcode$/, '');
    saveCalendar(queueCalendar(queue, short, { quietHours, utcOffsetMinutes, changeMinutes: CHANGE_MINUTES }, clock, Date.now(), calendar), 'prints');
  };
  const left = rows.filter((row) => row.run && Object.keys(row.times).length > 1);

  return (
    <div className="queue">
      <p>{t.doneAt(<strong>{clock(last.finish)}</strong>, sooner < SAME_MS ? null : format.durationWords(sooner / 1000))}</p>
      <QueueClock queue={queue} from={from} options={options} swatch={swatch} />
      <ol className="queue__list">
        {queue.map((print) => (
          <li key={print.index}>
            <span className="many__name">{nameOf(print)}</span>
            <span className="queue__times">{t.times(<strong>{clock(print.at)}</strong>, clock(print.finish))}</span>
            <span className="muted">
              {t.about({
                quiet: print.quietSeconds > 0 ? format.duration(print.quietSeconds) : null,
                longer: print.added >= 30 ? format.duration(print.added) : null,
                pauses: print.nightPauses.length > 0,
                loudStart: print.loudStart,
              })}
            </span>
          </li>
        ))}
      </ol>
      {starts ? (
        <p>
          {t.numbered}{format.gap}
          <button type="button" className="link-button" onClick={() => onStarts(null)}>
            {t.oneStart}
          </button>
        </p>
      ) : null}
      <div className="result__actions">
        {starts ? null : (
          <button type="button" className="button" onClick={() => onStarts(new Map(queue.map((print) => [plan.items[print.index]?.row.key ?? '', print.at])))}>
            {t.makeEach}
          </button>
        )}
        <button type="button" className="button" onClick={remind}>
          <BellIcon size={18} /> {t.calendar}
        </button>
      </div>
      {left.length > 0 ? <p className="muted small">{t.left(format.list(left.map((row) => row.file.name)))}</p> : null}
    </div>
  );
}

const HEIGHT = 44;
const FOOT = 24;

function QueueClock({ queue, from, options, swatch }: { queue: readonly QueuedPrint[]; from: number; options: EngineOptions; swatch: string }) {
  const { format } = useWords();
  const [ref, width] = useWidth<HTMLDivElement>();
  const { quietHours = [], utcOffsetMinutes: offset = 0 } = options;
  const to = queue.at(-1)?.finish ?? from;
  const span = to - from;
  const x = (at: number): number => (Math.min(Math.max(at - from, 0), span) / span) * width;
  return (
    <div ref={ref} className="chart queue__clock">
      {width > 0 ? (
        <svg width={width} height={HEIGHT + FOOT} aria-hidden="true">
          {windowOccurrences(quietHours, from, to, offset).map(({ start, end }) => (
            <rect key={start} className="queue__night" x={x(start)} y={0} width={Math.max(0, x(end) - x(start))} height={HEIGHT} />
          ))}
          {queue.map((print, i) => {
            const kind = print.quietSeconds > 0 ? swatch : 'normal';
            return (
              <g key={print.index}>
                <rect className={`level-fill--${kind}`} x={x(print.at)} y={10} width={Math.max(3, x(print.finish) - x(print.at) - 2)} height={HEIGHT - 20} rx={5} />
                {x(print.finish) - x(print.at) > 18 ? (
                  <text className={`queue__number queue__number--${kind}`} x={x(print.at) + 9} y={HEIGHT / 2 + 4}>
                    {i + 1}
                  </text>
                ) : null}
              </g>
            );
          })}
          {clockTicks(from, to, offset, Math.max(2, width / 76))
            .filter(({ at }) => x(at) > 20 && x(at) < width - 20)
            .map(({ at }) => (
              <text key={at} className="tick-label" x={x(at)} y={HEIGHT + 18} textAnchor="middle">
                {format.clockTick(at, offset)}
              </text>
            ))}
        </svg>
      ) : null}
    </div>
  );
}
