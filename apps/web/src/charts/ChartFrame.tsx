import { useId, useState, type ReactNode } from 'react';
import { useCommon } from '../i18n/common';
import '../styles/charts.css';

export interface LegendItem {
  /** Level key for the swatch colour: "normal", "evening", "night", "silent" or "custom". */
  swatch: string;
  label: string;
}

interface ChartFrameProps {
  title: string;
  subtitle?: ReactNode;
  legend?: LegendItem[];
  chart: ReactNode;
  /** The same data as a table: the text alternative every chart ships with. */
  table: ReactNode;
  note?: ReactNode;
}

export function ChartFrame({ title, subtitle, legend, chart, table, note }: ChartFrameProps) {
  const { chart: t } = useCommon();
  const [showTable, setShowTable] = useState(false);
  const id = useId();
  return (
    <figure className="chart" aria-labelledby={`${id}-title`}>
      <div className="chart__head">
        <figcaption>
          <span id={`${id}-title`} className="chart__title">
            {title}
          </span>
          {subtitle ? <span className="chart__subtitle">{subtitle}</span> : null}
        </figcaption>
        <button
          type="button"
          className="button button--quiet button--small"
          aria-pressed={showTable}
          aria-controls={`${id}-body`}
          onClick={() => setShowTable((value) => !value)}
        >
          {showTable ? t.showChart : t.showTable}
        </button>
      </div>
      {legend && legend.length > 0 && !showTable ? (
        <ul className="legend" aria-label={t.legend}>
          {legend.map((item) => (
            <li key={item.label}>
              <span className={`legend__swatch level-fill--${item.swatch}`} aria-hidden="true" />
              {item.label}
            </li>
          ))}
        </ul>
      ) : null}
      <div id={`${id}-body`} className="chart__body">
        {showTable ? <div className="table-scroll">{table}</div> : chart}
      </div>
      {note ? <div className="chart__note">{note}</div> : null}
    </figure>
  );
}

interface TooltipProps {
  /** Horizontal anchor in pixels from the left edge of the chart. */
  x: number;
  /** Top edge in pixels. */
  y: number;
  chartWidth: number;
  children: ReactNode;
}

const TOOLTIP_WIDTH = 190;

/** Readout for the hovered or focused mark. It repeats values the table view also holds. */
export function Tooltip({ x, y, chartWidth, children }: TooltipProps) {
  const width = Math.min(TOOLTIP_WIDTH, chartWidth);
  const left = Math.min(Math.max(0, x - width / 2), Math.max(0, chartWidth - width));
  return (
    <div className="chart-tooltip" style={{ left, top: y, width }} aria-hidden="true">
      {children}
    </div>
  );
}
