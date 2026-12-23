import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useCommon } from '../i18n/common';
import type { CommonTexts } from '../i18n/common/en';
import { bandPosition, maxValue, mergeBands, seriesTotal, toBands, trimEmptyTail, type Band } from '../lib/histogram';
import { useWidth } from '../lib/hooks';
import { niceTicks, timeUnitFor } from '../lib/scale';
import { ChartFrame, Tooltip } from './ChartFrame';
import '../styles/charts.css';

export interface CapLine {
  value: number;
  label: string;
}

/** A stretch of the axis that is meant to stay empty. */
export interface Shade {
  from: number;
  to: number;
  label: string;
}

interface BandChartProps {
  title: string;
  subtitle: ReactNode;
  /** What the bands measure, for the axis title: "Speed". */
  quantity: string;
  unit: string;
  edges: readonly number[];
  before: readonly number[];
  after: readonly number[];
  afterLabel: string;
  /** Level key that colours the "after" bars. */
  afterSwatch: string;
  caps: CapLine[];
  shades?: Shade[];
}

const NO_SHADES: Shade[] = [];
const LEFT = 38;
const RIGHT = 8;
const PLOT_HEIGHT = 168;
const AXIS_HEIGHT = 42;
const HEAD_HEIGHT = 20;
const CAP_ROW_HEIGHT = 15;
const MIN_BAND_WIDTH = 24;
const MAX_BAR_WIDTH = 24;
const BAR_GAP = 2;

/** `said` in words, for a screen reader, or short with a dash. */
function range(band: Band, unit: string, said: boolean, { chart: t, format }: CommonTexts): string {
  const from = format.number(band.lower);
  if (band.upper === null) return t.above(from, unit).trim();
  const to = format.number(band.upper);
  return (said ? t.fromTo(from, to, unit) : `${from}–${to} ${unit}`).trim();
}

/** Bar with a rounded data end and a square foot on the baseline. */
function barPath(x: number, baseline: number, width: number, height: number): string {
  const r = Math.min(4, width / 2, height);
  const top = baseline - height;
  return `M${x},${baseline}V${top + r}Q${x},${top} ${x + r},${top}H${x + width - r}Q${x + width},${top} ${x + width},${top + r}V${baseline}Z`;
}

function describe(name: string, bands: readonly Band[], series: number, unit: string, texts: CommonTexts): string {
  let peak: Band | null = null;
  let highest: Band | null = null;
  for (const band of bands) {
    const value = band.values[series] ?? 0;
    if (value <= 0) continue;
    highest = band;
    if (!peak || value > (peak.values[series] ?? 0)) peak = band;
  }
  if (!peak || !highest) return texts.chart.noTime(name);
  return texts.chart.most(name, range(peak, unit, true, texts), range(highest, unit, true, texts));
}

export function BandChart(props: BandChartProps) {
  const { title, subtitle, quantity, unit, edges, before, after, afterLabel, afterSwatch, caps, shades = NO_SHADES } = props;
  const texts = useCommon();
  const { chart: t, format } = texts;
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);

  const fine = useMemo(() => {
    const keep = Math.max(0, ...caps.map((c) => c.value), ...shades.map((s) => s.to));
    return trimEmptyTail(toBands(edges, [before, after]), keep);
  }, [edges, before, after, caps, shades]);

  const plotWidth = Math.max(0, width - LEFT - RIGHT);
  const bands = useMemo(
    () => mergeBands(fine, Math.max(3, Math.floor(plotWidth / MIN_BAND_WIDTH)), shades),
    [fine, plotWidth, shades],
  );

  const peak = maxValue(bands);
  const timeUnit = timeUnitFor(peak);
  const ticks = niceTicks(peak / timeUnit.seconds, 4);
  const yMax = (ticks[ticks.length - 1] ?? 1) * timeUnit.seconds;

  // The shades are named above the caps, so that no cap's line runs through the name.
  const firstCapRow = shades.length > 0 ? 1 : 0;
  const top = HEAD_HEIGHT + (firstCapRow + caps.length) * CAP_ROW_HEIGHT;
  const baseline = top + PLOT_HEIGHT;
  const height = baseline + AXIS_HEIGHT;
  const bandWidth = bands.length > 0 ? plotWidth / bands.length : 0;
  const barWidth = Math.max(3, Math.min(MAX_BAR_WIDTH, (bandWidth - 8 - BAR_GAP) / 2));
  const y = (seconds: number): number => baseline - (seconds / yMax) * PLOT_HEIGHT;

  const boundaries = bands.map((b) => b.lower).concat(bands[bands.length - 1]?.upper ?? []);
  const widest = Math.max(1, ...boundaries.map((v) => format.compact(v).length));
  const labelEvery = Math.max(1, Math.ceil((widest * 6.4 + 10) / Math.max(1, bandWidth)));

  const names = [t.sliced, afterLabel] as const;
  const summary = format.join(describe(names[0], fine, 0, unit, texts), describe(names[1], fine, 1, unit, texts));
  const activeBand = active !== null ? bands[active] : undefined;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const last = bands.length - 1;
    let next: number | null | undefined;
    if (event.key === 'ArrowRight') next = Math.min(last, (active ?? -1) + 1);
    else if (event.key === 'ArrowLeft') next = Math.max(0, (active ?? bands.length) - 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    else if (event.key === 'Escape') next = null;
    if (next === undefined) return;
    event.preventDefault();
    setActive(next);
  };

  const empty = peak <= 0;

  const chart = empty ? (
    <p className="chart__empty">{t.empty}</p>
  ) : (
    <div
      ref={ref}
      className="chart__plot"
      tabIndex={0}
      role="group"
      aria-label={t.keys(title)}
      onKeyDown={onKeyDown}
      onBlur={() => setActive(null)}
      onPointerLeave={() => setActive(null)}
    >
      {width > 0 ? (
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={summary}>
          <text className="axis-title" x={0} y={12}>
            {t.timeInBand[timeUnit.short]}
          </text>

          {ticks.map((tick) => (
            <g key={tick}>
              <line className={tick === 0 ? 'axis-line' : 'grid-line'} x1={LEFT} x2={width - RIGHT} y1={y(tick * timeUnit.seconds)} y2={y(tick * timeUnit.seconds)} />
              <text className="tick-label" x={LEFT - 6} y={y(tick * timeUnit.seconds) + 4} textAnchor="end">
                {format.decimal(tick, String(tick).split('.')[1]?.length ?? 0)}
              </text>
            </g>
          ))}

          {shades.map((shade, i) => {
            const x = LEFT + bandPosition(bands, shade.from) * bandWidth;
            const end = LEFT + bandPosition(bands, shade.to) * bandWidth;
            const flip = x > width - 110;
            return (
              <g key={shade.label}>
                <rect className="shade" x={x} y={HEAD_HEIGHT} width={Math.max(2, end - x)} height={baseline - HEAD_HEIGHT} />
                {i === 0 ? (
                  <text className="reference-label" x={flip ? end - 5 : x + 5} y={HEAD_HEIGHT + 11} textAnchor={flip ? 'end' : 'start'}>
                    {shade.label}
                  </text>
                ) : null}
              </g>
            );
          })}

          {activeBand && active !== null ? (
            <rect className="hover-column" x={LEFT + active * bandWidth} y={top} width={bandWidth} height={PLOT_HEIGHT} />
          ) : null}

          {bands.map((band, i) => {
            const centre = LEFT + (i + 0.5) * bandWidth;
            return (
              <g key={`${band.lower}-${band.upper}`}>
                {[0, 1].map((series) => {
                  const value = band.values[series] ?? 0;
                  if (value <= 0) return null;
                  const barHeight = Math.max(1.5, baseline - y(value));
                  const x = series === 0 ? centre - BAR_GAP / 2 - barWidth : centre + BAR_GAP / 2;
                  return (
                    <path
                      key={series}
                      className={series === 0 ? 'level-fill--normal' : `level-fill--${afterSwatch}`}
                      d={barPath(x, baseline, barWidth, barHeight)}
                    />
                  );
                })}
              </g>
            );
          })}

          {caps.map((cap, row) => {
            const x = LEFT + bandPosition(bands, cap.value) * bandWidth;
            const labelY = HEAD_HEIGHT + (firstCapRow + row) * CAP_ROW_HEIGHT + 11;
            const flip = x > width - 110;
            return (
              <g key={cap.label}>
                <line className="reference-line" x1={x} x2={x} y1={labelY - 9} y2={baseline} />
                <text className="reference-label" x={flip ? x - 5 : x + 5} y={labelY} textAnchor={flip ? 'end' : 'start'}>
                  {cap.label}
                </text>
              </g>
            );
          })}

          {boundaries.map((value, i) => {
            if (i % labelEvery !== 0) return null;
            const x = LEFT + i * bandWidth;
            const atEnd = i === bands.length;
            return (
              <text key={value} className="tick-label" x={x} y={baseline + 16} textAnchor={atEnd ? 'end' : 'middle'}>
                {format.compact(value)}
              </text>
            );
          })}
          <text className="axis-title" x={LEFT + plotWidth / 2} y={baseline + 36} textAnchor="middle">
            {quantity}, {unit}
          </text>

          {bands.map((band, i) => (
            <rect
              key={`hit-${band.lower}`}
              className="hit-area"
              x={LEFT + i * bandWidth}
              y={top}
              width={bandWidth}
              height={PLOT_HEIGHT + 4}
              onPointerEnter={() => setActive(i)}
              onPointerDown={() => setActive(i)}
            />
          ))}
        </svg>
      ) : null}

      {activeBand && active !== null ? (
        <Tooltip x={LEFT + (active + 0.5) * bandWidth} y={top + 4} chartWidth={width}>
          <p className="chart-tooltip__title">{range(activeBand, unit, false, texts)}</p>
          {[0, 1].map((series) => (
            <p key={series} className="chart-tooltip__row">
              <span className={`chart-tooltip__key level-fill--${series === 0 ? 'normal' : afterSwatch}`} />
              <strong>{format.duration(activeBand.values[series] ?? 0)}</strong>
              <span>{names[series]}</span>
            </p>
          ))}
        </Tooltip>
      ) : null}

      <p className="sr-only" aria-live="polite">
        {activeBand
          ? t.band(range(activeBand, unit, true, texts), format.duration(activeBand.values[0] ?? 0), afterLabel, format.duration(activeBand.values[1] ?? 0))
          : ''}
      </p>
    </div>
  );

  const table = (
    <table className="data-table">
      <caption className="sr-only">{title}</caption>
      <thead>
        <tr>
          <th scope="col">
            {quantity}, {unit}
          </th>
          <th scope="col" className="num">
            {t.sliced}
          </th>
          <th scope="col" className="num">
            {afterLabel}
          </th>
        </tr>
      </thead>
      <tbody>
        {fine.map((band) => (
          <tr key={`${band.lower}-${band.upper}`}>
            <th scope="row">{range(band, '', false, texts)}</th>
            <td className="num">{format.duration(band.values[0] ?? 0)}</td>
            <td className="num">{format.duration(band.values[1] ?? 0)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">{t.total}</th>
          <td className="num">{format.duration(seriesTotal(fine, 0))}</td>
          <td className="num">{format.duration(seriesTotal(fine, 1))}</td>
        </tr>
      </tfoot>
    </table>
  );

  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      legend={[
        { swatch: 'normal', label: names[0] },
        { swatch: afterSwatch, label: names[1] },
      ]}
      chart={chart}
      table={table}
    />
  );
}
