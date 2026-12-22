import type { NightSummary, Recording } from '@u1-hush/acoustics';
import { formatClock, runtimeUtcOffset } from '../lib/format';

const WIDTH = 640;
const HEIGHT = 240;
const LEFT = 34;
const RIGHT = 8;
const TOP = 22;
const BOTTOM = HEIGHT - 26;
/** A chart of a silent night would otherwise blow up its own noise. */
const LEAST_TOP_DB = 20;
const HOUR = 3600_000;

/** Level per minute above the night's own quiet: a bar for the mean, a thin line up to the loudest moment of the minute. */
export function NightChart({ summary, recording }: { summary: NightSummary; recording: Recording }) {
  const start = Date.parse(recording.startedAt);
  const span = Math.max(60, recording.durationSeconds);
  const top = Math.ceil(Math.max(LEAST_TOP_DB, ...summary.minutes.map((m) => (m.peakAboveQuietDb === m.peakAboveQuietDb ? m.peakAboveQuietDb : 0))) / 10) * 10;
  const x = (seconds: number): number => LEFT + (seconds / span) * (WIDTH - LEFT - RIGHT);
  const y = (db: number): number => BOTTOM - (Math.max(0, Math.min(top, db)) / top) * (BOTTOM - TOP);
  const slot = (60 / span) * (WIDTH - LEFT - RIGHT);
  const ticks = Array.from({ length: top / 10 + 1 }, (_, i) => i * 10);

  const offset = runtimeUtcOffset(start) * 60_000;
  const step = span > 5 * 3600 ? 2 * HOUR : span > 1.5 * 3600 ? HOUR : span > 1800 ? HOUR / 4 : HOUR / 12;
  const hours: number[] = [];
  for (let t = Math.ceil((start + offset) / step) * step - offset; t < start + 1000 * span; t += step) hours.push(t);

  const bars = (value: 'aboveQuietDb' | 'peakAboveQuietDb', width: number): string =>
    summary.minutes
      .filter((m) => m[value] === m[value])
      .map((m) => {
        const at = x(m.start) + (slot - width) / 2;
        return `M${at.toFixed(1)} ${BOTTOM}V${y(m[value]).toFixed(1)}h${width.toFixed(1)}V${BOTTOM}Z`;
      })
      .join('');

  return (
    <figure className="hm-night">
      <figcaption>
        <strong>Minute by minute,</strong> in dB above the quietest part of the night. Solid: the average of the minute. Faint: its
        loudest eighth of a second. The numbers are the moments listed below.
      </figcaption>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label="Sound level over the night; the tables below have the numbers">
        {ticks.map((db) => (
          <g key={db}>
            <line x1={LEFT} x2={WIDTH - RIGHT} y1={y(db)} y2={y(db)} className={db === 0 ? 'hm-bands__zero' : 'hm-bands__grid'} />
            <text x={LEFT - 6} y={y(db) + 4} textAnchor="end" className="hm-bands__tick">
              {db}
            </text>
          </g>
        ))}
        <path d={bars('peakAboveQuietDb', Math.max(0.6, slot * 0.5))} className="hm-night__peak" />
        <path d={bars('aboveQuietDb', Math.max(0.8, slot * 0.98))} className="hm-night__mean" />
        {recording.gaps
          .filter((g) => g.seconds > 60)
          .map((g) => (
            <rect key={g.atSeconds} x={x(g.atSeconds)} width={Math.max(1, x(g.atSeconds + g.seconds) - x(g.atSeconds))} y={TOP} height={BOTTOM - TOP} className="hm-night__gap">
              <title>The phone was not listening</title>
            </rect>
          ))}
        {summary.moments.map((m, i) => (
          <text key={m.at} x={Math.max(LEFT + 6, Math.min(WIDTH - RIGHT - 6, x(m.at)))} y={y(m.aboveQuietDb) - 6} textAnchor="middle" className="hm-night__mark">
            {i + 1}
          </text>
        ))}
        {hours.map((t) => (
          <text key={t} x={x((t - start) / 1000)} y={HEIGHT - 8} textAnchor="middle" className="hm-bands__tick">
            {formatClock(t, runtimeUtcOffset(t))}
          </text>
        ))}
      </svg>
    </figure>
  );
}
