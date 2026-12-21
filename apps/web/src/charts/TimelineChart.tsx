import type { HushReport, QuietWindow, SwitchPoint } from '@u1-hush/core';
import { useMemo, useState, type KeyboardEvent } from 'react';
import { formatClock, formatClockWithDay, formatDay, formatDuration } from '../lib/format';
import { useWidth } from '../lib/hooks';
import { levelKey, levelName } from '../lib/levels';
import { clockTicks } from '../lib/scale';
import { levelRuns, placeLabels, windowOccurrences } from '../lib/timeline';
import { ChartFrame, Tooltip, type LegendItem } from './ChartFrame';

interface TimelineChartProps {
  report: HushReport;
  /** True for invented sample data, which must not be labelled as a prediction. */
  sample: boolean;
  /** Null when the whole print is quiet. */
  quietHours: QuietWindow[] | null;
  marginMinutes: number;
}

interface Segment {
  level: string;
  /** Seconds from print start. */
  start: number;
  end: number;
  /** Layer range, or null for the start-up stretch before the first layer. */
  layers: [first: number, last: number] | null;
}

const WINDOW_LANE = 22;
/** The finish-by label gets a row of its own, so it can never sit on a lane title. */
const REFERENCE_ROW = 18;
/** Half the width of a clock label. Ticks closer than this to an edge are aligned to it instead of centred. */
const TICK_HALF = 20;
const LANE_TITLE = 18;
const BAR = 22;
const LANE_GAP = 14;
const SWITCH_ROW = 32;
const SWITCH_LABEL_WIDTH = 66;
const AXIS_HEIGHT = 36;
const SEGMENT_GAP = 2;

function segmentsOf(report: HushReport): Segment[] {
  const runs = levelRuns(report.layers);
  const segments: Segment[] = [];
  const first = runs[0];
  if (first && first.start > 0) segments.push({ level: 'normal', start: 0, end: first.start, layers: null });
  runs.forEach((run, i) => {
    // The few seconds of end G-code are drawn as part of the last stretch.
    const end = i === runs.length - 1 ? Math.max(run.end, report.after.time) : run.end;
    segments.push({ level: run.level, start: run.start, end, layers: [run.firstLayer, run.lastLayer] });
  });
  return segments;
}

export function TimelineChart({ report, sample, quietHours, marginMinutes }: TimelineChartProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);

  const startAt = report.startAt;
  const offset = report.utcOffsetMinutes;
  const segments = useMemo(() => segmentsOf(report), [report]);
  const finishBy = report.finishBy?.requested ?? null;
  const lastInstant = Math.max(report.before.finishAt, report.after.finishAt, finishBy ?? 0);
  // A little room after the last finish so its end is not flush with the edge.
  const endAt = lastInstant + (lastInstant - startAt) * 0.03;
  const span = Math.max(1, endAt - startAt);
  const x = (ms: number): number => ((ms - startAt) / span) * width;
  const xAt = (seconds: number): number => x(startAt + seconds * 1000);
  const clock = (ms: number): string => formatClock(ms, offset);
  const name = (level: string): string => levelName(level, report.policy);

  const windows = useMemo(
    () => (quietHours ? windowOccurrences(quietHours, startAt, endAt, offset) : []),
    [quietHours, startAt, endAt, offset],
  );

  const switchLabels = useMemo(
    () =>
      placeLabels(
        report.switches.map((s) => ({ item: s, anchor: x(s.atClock), width: SWITCH_LABEL_WIDTH })),
        width,
        2,
      ),
    // `x` is rebuilt every render but depends only on `startAt`, `span` and `width`.
    [report.switches, width, startAt, span],
  );
  const switchRows = switchLabels.reduce((rows, label) => Math.max(rows, label.row + 1), 0);

  const windowTop = 0;
  const referenceTop = windowTop + (quietHours ? WINDOW_LANE + LANE_GAP : 0);
  const slicedTitle = referenceTop + (finishBy !== null ? REFERENCE_ROW : 0) + LANE_TITLE - 5;
  const slicedBar = slicedTitle + 5;
  const hushTitle = slicedBar + BAR + LANE_GAP + LANE_TITLE - 5;
  const hushBar = hushTitle + 5;
  const switchTop = hushBar + BAR + 10;
  const axisTop = switchTop + switchRows * SWITCH_ROW + (switchRows > 0 ? 4 : 0);
  const height = axisTop + AXIS_HEIGHT;

  const ticks = clockTicks(startAt, endAt, offset, Math.max(2, Math.floor(width / 68)));
  const activeSegment = active !== null ? segments[active] : undefined;
  const levelsShown = Array.from(new Set(segments.map((s) => s.level)));

  const legend: LegendItem[] = [
    ...levelsShown.map((level) => ({
      swatch: levelKey(level),
      label: level === 'normal' ? 'As sliced' : `${name(level)} mode`,
    })),
    ...(quietHours ? [{ swatch: 'window', label: 'Quiet hours' }] : []),
  ];

  const describeSegment = (segment: Segment): string => {
    const from = formatClockWithDay(startAt + segment.start * 1000, startAt, offset);
    const to = formatClockWithDay(startAt + segment.end * 1000, startAt, offset);
    const what = segment.layers
      ? `${segment.level === 'normal' ? 'As sliced' : `${name(segment.level)} mode`}, layers ${segment.layers[0] + 1} to ${segment.layers[1] + 1}`
      : 'Start-up: heating and homing';
    return `${what}, ${from} to ${to}, ${formatDuration(segment.end - segment.start)}.`;
  };

  const summary =
    `Print timeline from ${formatDay(startAt, offset)} ${clock(startAt)}. ` +
    `As sliced it finishes at ${formatClockWithDay(report.before.finishAt, startAt, offset)}. ` +
    `With Hush it finishes at ${formatClockWithDay(report.after.finishAt, startAt, offset)}. ` +
    (report.switches.length === 0
      ? 'There are no mode switches.'
      : `${report.switches.length} mode ${report.switches.length === 1 ? 'switch' : 'switches'}: ` +
        report.switches
          .slice(0, 6)
          .map((s) => `${clock(s.atClock)} at layer ${s.layer + 1} to ${name(s.to)}`)
          .join('; ') +
        (report.switches.length > 6 ? '; and more in the table view.' : '.'));

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const last = segments.length - 1;
    let next: number | null | undefined;
    if (event.key === 'ArrowRight') next = Math.min(last, (active ?? -1) + 1);
    else if (event.key === 'ArrowLeft') next = Math.max(0, (active ?? segments.length) - 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    else if (event.key === 'Escape') next = null;
    if (next === undefined) return;
    event.preventDefault();
    setActive(next);
  };

  const chart = (
    <div
      ref={ref}
      className="chart__plot"
      tabIndex={0}
      role="group"
      aria-label="Print timeline. Use the left and right arrow keys to read each stretch."
      onKeyDown={onKeyDown}
      onBlur={() => setActive(null)}
      onPointerLeave={() => setActive(null)}
    >
      {width > 0 ? (
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={summary}>
          {windows.map((w) => {
            const left = Math.max(0, x(w.start));
            const right = Math.min(width, x(w.end));
            const label = `Quiet hours ${w.window.start}–${w.window.end}`;
            const fits = right - left > label.length * 6.3 + 12;
            const shortFits = right - left > 44;
            return (
              <g key={`${w.start}`}>
                <rect className="quiet-column" x={left} y={windowTop + WINDOW_LANE} width={Math.max(0, right - left)} height={axisTop - WINDOW_LANE} />
                <rect className="quiet-band" x={left} y={windowTop} width={Math.max(0, right - left)} height={WINDOW_LANE} rx={4} />
                {fits || shortFits ? (
                  <text className="quiet-band__label" x={left + 8} y={windowTop + 15}>
                    {fits ? label : 'Quiet'}
                  </text>
                ) : null}
              </g>
            );
          })}

          {ticks.map((tick) => {
            const at = x(tick.at);
            const anchor = at < TICK_HALF ? 'start' : at > width - TICK_HALF ? 'end' : 'middle';
            return (
              <g key={tick.at}>
                <line className="grid-line" x1={at} x2={at} y1={windowTop} y2={axisTop} />
                <text className="tick-label" x={at} y={axisTop + 15} textAnchor={anchor}>
                  {clock(tick.at)}
                </text>
                {tick.midnight ? (
                  <text className="tick-label tick-label--day" x={at} y={axisTop + 29} textAnchor={anchor}>
                    {formatDay(tick.at, offset)}
                  </text>
                ) : null}
              </g>
            );
          })}
          <line className="axis-line" x1={0} x2={width} y1={axisTop} y2={axisTop} />

          <text className="lane-title" x={0} y={slicedTitle}>
            As sliced, finishes {clock(report.before.finishAt)}
          </text>
          <rect className="level-fill--normal" x={0} y={slicedBar} width={Math.max(2, x(report.before.finishAt))} height={BAR} rx={4} />

          <text className="lane-title" x={0} y={hushTitle}>
            With Hush, finishes {clock(report.after.finishAt)}
          </text>
          {segments.map((segment, i) => {
            const left = xAt(segment.start) + (i === 0 ? 0 : SEGMENT_GAP / 2);
            const right = xAt(segment.end) - (i === segments.length - 1 ? 0 : SEGMENT_GAP / 2);
            const w = Math.max(1, right - left);
            const key = levelKey(segment.level);
            const text = segment.layers ? (segment.level === 'normal' ? 'As sliced' : name(segment.level)) : '';
            const fits = text !== '' && w > text.length * 6.6 + 14;
            return (
              <g key={`${segment.start}`}>
                <rect
                  className={`level-fill--${key}${active === i ? ' is-active' : ''}`}
                  x={left}
                  y={hushBar}
                  width={w}
                  height={BAR}
                  rx={Math.min(4, w / 2)}
                />
                {fits ? (
                  <text className={`segment-label segment-label--${key}`} x={left + 7} y={hushBar + 15}>
                    {text}
                  </text>
                ) : null}
              </g>
            );
          })}

          {finishBy !== null ? (
            <g>
              <line className="reference-line" x1={x(finishBy)} x2={x(finishBy)} y1={referenceTop} y2={axisTop} />
              {/* The label sits on whichever side of the line has room. */}
              <text
                className="reference-label"
                x={x(finishBy) + (x(finishBy) > width / 2 ? -5 : 5)}
                y={referenceTop + 12}
                textAnchor={x(finishBy) > width / 2 ? 'end' : 'start'}
              >
                Finish by {clock(finishBy)}
              </text>
            </g>
          ) : null}

          {report.switches.map((s) => (
            <line key={`mark-${s.atSeconds}`} className="switch-mark" x1={x(s.atClock)} x2={x(s.atClock)} y1={hushBar - 3} y2={hushBar + BAR + 5} />
          ))}
          {switchLabels.map(({ item, x: labelX, row }) => {
            const anchor = x(item.atClock);
            const labelTop = switchTop + row * SWITCH_ROW;
            return (
              <g key={`label-${item.atSeconds}`}>
                <line className="switch-leader" x1={anchor} x2={anchor} y1={hushBar + BAR + 5} y2={labelTop + 2} />
                <text className="switch-label" x={labelX + SWITCH_LABEL_WIDTH / 2} y={labelTop + 14} textAnchor="middle">
                  {clock(item.atClock)}
                </text>
                <text className="switch-label switch-label--layer" x={labelX + SWITCH_LABEL_WIDTH / 2} y={labelTop + 27} textAnchor="middle">
                  layer {item.layer + 1}
                </text>
              </g>
            );
          })}

          {segments.map((segment, i) => (
            <rect
              key={`hit-${segment.start}`}
              className="hit-area"
              x={xAt(segment.start)}
              y={hushBar - 8}
              width={Math.max(1, xAt(segment.end) - xAt(segment.start))}
              height={BAR + 16}
              onPointerEnter={() => setActive(i)}
              onPointerDown={() => setActive(i)}
            />
          ))}
        </svg>
      ) : null}

      {activeSegment ? (
        <Tooltip x={(xAt(activeSegment.start) + xAt(activeSegment.end)) / 2} y={hushBar + BAR + 8} chartWidth={width}>
          <p className="chart-tooltip__title">
            {activeSegment.layers
              ? activeSegment.level === 'normal'
                ? 'As sliced'
                : `${name(activeSegment.level)} mode`
              : 'Start-up (heating, homing)'}
          </p>
          <p className="chart-tooltip__row">
            <span className={`chart-tooltip__key level-fill--${levelKey(activeSegment.level)}`} />
            <strong>{formatDuration(activeSegment.end - activeSegment.start)}</strong>
            <span>
              {clock(startAt + activeSegment.start * 1000)}–{clock(startAt + activeSegment.end * 1000)}
            </span>
          </p>
          {activeSegment.layers ? (
            <p className="chart-tooltip__row">
              <span>
                Layers {activeSegment.layers[0] + 1}–{activeSegment.layers[1] + 1}
              </span>
            </p>
          ) : null}
        </Tooltip>
      ) : null}

      <p className="sr-only" aria-live="polite">
        {activeSegment ? describeSegment(activeSegment) : ''}
      </p>
    </div>
  );

  const table = (
    <>
      <table className="data-table">
        <caption>Stretches of the print with Hush</caption>
        <thead>
          <tr>
            <th scope="col">Mode</th>
            <th scope="col">From</th>
            <th scope="col">To</th>
            <th scope="col">Layers</th>
            <th scope="col" className="num">
              Length
            </th>
          </tr>
        </thead>
        <tbody>
          {segments.map((segment) => (
            <tr key={segment.start}>
              <th scope="row">{segment.layers ? (segment.level === 'normal' ? 'As sliced' : name(segment.level)) : 'Start-up'}</th>
              <td className="num">{formatClockWithDay(startAt + segment.start * 1000, startAt, offset)}</td>
              <td className="num">{formatClockWithDay(startAt + segment.end * 1000, startAt, offset)}</td>
              <td className="num">{segment.layers ? `${segment.layers[0] + 1}–${segment.layers[1] + 1}` : ''}</td>
              <td className="num">{formatDuration(segment.end - segment.start)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <SwitchTable switches={report.switches} startAt={startAt} offset={offset} name={name} />
    </>
  );

  const unlabelled = report.switches.length - switchLabels.length;

  return (
    <ChartFrame
      title="When the print is quiet"
      subtitle={`${sample ? 'Sample data' : 'Predicted'}. Starts ${formatDay(startAt, offset)} ${clock(startAt)}.`}
      legend={legend}
      chart={chart}
      table={table}
      note={
        <>
          {unlabelled > 0 && width > 0 ? (
            <p>
              {switchLabels.length} of {report.switches.length} switches are labelled here. The table view lists all of them.
            </p>
          ) : null}
          {quietHours ? (
            <p>
              Modes change at layer boundaries. A layer that touches quiet hours, with a {marginMinutes} minute margin on each
              side, is printed quiet.
            </p>
          ) : null}
          {report.abBlocks !== null ? (
            <p>A/B test. Blocks change at layer boundaries, and the first two layers print as sliced.</p>
          ) : null}
        </>
      }
    />
  );
}

function SwitchTable({
  switches,
  startAt,
  offset,
  name,
}: {
  switches: SwitchPoint[];
  startAt: number;
  offset: number;
  name: (level: string) => string;
}) {
  if (switches.length === 0) return <p className="chart__empty">There are no mode switches in this print.</p>;
  return (
    <table className="data-table">
      <caption>Mode switches</caption>
      <thead>
        <tr>
          <th scope="col">Clock time</th>
          <th scope="col" className="num">
            Layer
          </th>
          <th scope="col" className="num">
            Height
          </th>
          <th scope="col">Change</th>
        </tr>
      </thead>
      <tbody>
        {switches.map((s) => (
          <tr key={s.atSeconds}>
            <th scope="row" className="num">
              {formatClockWithDay(s.atClock, startAt, offset)}
            </th>
            <td className="num">{s.layer + 1}</td>
            <td className="num">{s.z.toFixed(2)} mm</td>
            <td>
              {name(s.from)} to {name(s.to)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
