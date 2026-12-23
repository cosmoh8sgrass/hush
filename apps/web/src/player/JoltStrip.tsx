import {  } from '@u1-hush/core';
import type { HushReport } from '@u1-hush/core';
import { useMemo, useState } from 'react';
import { Tooltip } from '../charts/ChartFrame';
import { formatClock, formatClockTick, formatNumber } from '../lib/format';
import { useWidth } from '../lib/hooks';
import { joltColumns, type JoltColumn } from '../lib/jolts';
import { levelKey } from '../lib/levels';
import { levelRuns } from '../lib/timeline';
import { clockTicks, niceTicks } from '../lib/scale';

interface JoltStripProps {
  report: HushReport;
  /** The layer that is replayed. */
  layer: number;
  onPick: (layer: number) => void;
}

const LEFT = 38;
const RIGHT = 2;
const TOP = 26;
const PLOT = 132;
const FOOT = 26;
const NARROWEST = 3;

function atLeast(value: number, height: number): number {
  return value > 0 ? Math.max(1.5, height) : 0;
}

/** Jolts a minute through the whole print, like the wave of a recording: a press picks the layer to replay. */
export function JoltStrip({ report, layer, onPick }: JoltStripProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const { layers, startAt, utcOffsetMinutes: offset } = report;
  const from = layers[0]?.startTime ?? 0;
  const to = layers[layers.length - 1]?.endTime ?? 0;
  const plot = Math.max(1, width - LEFT - RIGHT);
  const scale = plot / Math.max(1, to - from);
  const columns = useMemo(() => joltColumns(layers, NARROWEST / scale), [layers, scale]);

  const quietRuns = useMemo(() => levelRuns(layers).filter((run) => run.level !== 'normal'), [layers]);

  const x = (seconds: number): number => LEFT + (seconds - from) * scale;
  const ticks = niceTicks(Math.max(1, ...columns.map((column) => Math.max(column.before, column.after))), 3);
  const top = ticks[ticks.length - 1] as number;
  const baseline = TOP + PLOT;
  const high = (perMinute: number): number => atLeast(perMinute, (perMinute / top) * PLOT);
  const clock = (seconds: number): string => formatClock(startAt + seconds * 1000, offset);
  const hours = clockTicks(startAt + from * 1000, startAt + to * 1000, offset, Math.max(2, plot / 76))
    .map(({ at }) => ({ at, x: x((at - startAt) / 1000) }))
    .filter((tick) => tick.x >= LEFT + 18 && tick.x <= width - 18);

  const picked = layers[layer];
  const shown = active === null ? undefined : columns[active];
  const pick = (column: JoltColumn): void => {
    if (column.quiet) onPick(column.firstLayer <= layer && layer <= column.lastLayer ? layer : Math.floor((column.firstLayer + column.lastLayer) / 2));
  };

  return (
    <div ref={ref} className="chart jolts" onPointerLeave={() => setActive(null)}>
      {width > 0 ? (
        <svg width={width} height={baseline + FOOT} viewBox={`0 0 ${width} ${baseline + FOOT}`} aria-hidden="true">
          <text className="axis-title" x={0} y={12}>
            Jolts a minute
          </text>
          {ticks.map((tick) => (
            <g key={tick}>
              <line className={tick === 0 ? 'axis-line' : 'grid-line'} x1={LEFT} x2={width - RIGHT} y1={baseline - (tick / top) * PLOT} y2={baseline - (tick / top) * PLOT} />
              <text className="tick-label" x={LEFT - 6} y={baseline - (tick / top) * PLOT + 4} textAnchor="end">
                {formatNumber(tick)}
              </text>
            </g>
          ))}
          {quietRuns.map((run) => (
            <g key={run.firstLayer} className={`level-fill--${levelKey(run.level)}`}>
              <rect x={x(run.start)} y={TOP} width={x(run.end) - x(run.start)} height={PLOT} opacity={0.1} />
              <rect x={x(run.start)} y={baseline} width={x(run.end) - x(run.start)} height={3} />
            </g>
          ))}
          {columns.map((column, i) => {
            const left = x(column.start);
            const wide = Math.max(1, x(column.end) - left - (scale * (column.end - column.start) > 6 ? 1.5 : 0.75));
            return (
              <g key={column.firstLayer} className={i === active ? 'jolts__column is-active' : 'jolts__column'}>
                <rect className="level-fill--normal" x={left} width={wide} y={baseline - high(column.before)} height={high(column.before)} opacity={column.quiet ? 0.45 : 1} />
                {column.quiet ? <rect className={`level-fill--${levelKey(column.level)}`} x={left} width={wide} y={baseline - high(column.after)} height={high(column.after)} /> : null}
              </g>
            );
          })}
          {picked ? (
            <g className="jolts__here">
              <line x1={x((picked.startTime + picked.endTime) / 2)} x2={x((picked.startTime + picked.endTime) / 2)} y1={TOP - 6} y2={baseline} />
              <circle cx={x((picked.startTime + picked.endTime) / 2)} cy={TOP - 6} r={4} />
            </g>
          ) : null}
          {hours.map((tick) => (
            <text key={tick.at} className="tick-label" x={tick.x} y={baseline + 20} textAnchor="middle">
              {formatClockTick(tick.at, offset)}
            </text>
          ))}
          {columns.map((column, i) => (
            <rect
              key={`hit-${column.firstLayer}`}
              className={column.quiet ? 'hit-area jolts__hit' : 'hit-area'}
              x={x(column.start)}
              y={TOP - 10}
              width={Math.max(1, x(column.end) - x(column.start))}
              height={PLOT + 10}
              onPointerEnter={() => setActive(i)}
              onClick={() => pick(column)}
            />
          ))}
        </svg>
      ) : null}
      {shown ? (
        <Tooltip x={(x(shown.start) + x(shown.end)) / 2} y={baseline + 4} chartWidth={width}>
          <p className="chart-tooltip__title">
            {clock(shown.start)}, {shown.firstLayer === shown.lastLayer ? `layer ${shown.firstLayer + 1}` : `layers ${shown.firstLayer + 1}–${shown.lastLayer + 1}`}
          </p>
          <p className="chart-tooltip__row">
            <span className="chart-tooltip__key level-fill--normal" />
            <strong>{formatNumber(shown.before)}</strong>
            <span>{shown.quiet ? 'as sliced' : 'left as sliced'}</span>
          </p>
          {shown.quiet ? (
            <p className="chart-tooltip__row">
              <span className={`chart-tooltip__key level-fill--${levelKey(shown.level)}`} />
              <strong>{formatNumber(shown.after)}</strong>
              <span>with Hush</span>
            </p>
          ) : null}
        </Tooltip>
      ) : null}
    </div>
  );
}
