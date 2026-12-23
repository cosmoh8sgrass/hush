import { useState } from 'react';
import { LEVEL_LOOK, QUIET_LEVELS } from '../../lib/levels';
import { formatDuration, formatNumber, formatPercent as percent } from '../../lib/format';
import ways from './ways.json';

type PrintId = keyof typeof ways;
type Planned = (typeof ways)['one']['stock'];

const PRINTS: Record<PrintId, { name: string; widest: number; ticks: number[] }> = {
  one: { name: 'One colour', widest: 0.7, ticks: [0, 0.2, 0.4, 0.6] },
  four: { name: 'Four colours', widest: 0.4, ticks: [0, 0.1, 0.2, 0.3] },
};
const PERCENTS = ['90', '80', '70', '60', '50', '40'] as const;

/** In a sentence, the sign stays on the line of its number. */
const formatPercent = (value: number): string => percent(value).replace(' ', '\u00a0');

interface Dot {
  key: string;
  /** Shares: how much longer the print takes, and how many of its jolts are left. */
  x: number;
  y: number;
  planned: Planned;
  label: string;
  look: string;
  side: 'above' | 'beside';
  /** Left out of the drawing: its neighbours say the same. */
  quietly?: boolean;
}

function dotsOf(print: PrintId): { slider: Dot[]; slicer: Dot; hush: Dot[] } {
  const { stock, slider, speeds, file } = ways[print];
  const dot = (key: string, planned: Planned, label: string, look: string, side: Dot['side'], quietly = false): Dot => ({
    key,
    x: planned.time / stock.time - 1,
    y: planned.jolts / stock.jolts,
    planned,
    label,
    look,
    side,
    quietly,
  });
  return {
    slider: [dot('stock', stock, 'As sliced', 'normal', 'above', true), ...PERCENTS.map((p) => dot(p, slider[p], `${p} %`, 'normal', 'beside', Number(p) > 60))],
    slicer: dot('speeds', speeds, 'Slower in the slicer', 'slicer', 'beside'),
    hush: (['evening', 'night', 'silent'] as const).map((level) => dot(level, file[level], LEVEL_LOOK[level].name, level, level === 'evening' ? 'beside' : 'above')),
  };
}

const inWords = ({ x, planned }: Dot): string => `${x > 0 ? `${formatPercent(x * 100)} longer` : formatDuration(planned.time)}, ${formatNumber(planned.jolts)} jolts`;

/** What is left of the jolts against what it costs in time: the speed setting next to Hush. */
export function Spread() {
  const [print, setPrint] = useState<PrintId>('one');
  const { widest, ticks } = PRINTS[print];
  const { slider, slicer, hush } = dotsOf(print);
  const at = ({ x, y }: Dot): { left: string; top: string } => ({ left: `${(x / widest) * 100}%`, top: `${(1 - y) * 100}%` });
  const line = (dots: Dot[]): string => dots.map(({ x, y }) => `${((x / widest) * 100).toFixed(2)},${((1 - y) * 100).toFixed(2)}`).join(' ');
  const { stock, slider: speed, file } = ways[print];
  // The highest setting that costs at least what Night costs.
  const alike = PERCENTS.find((p) => speed[p].time >= file.night.time) ?? '40';
  const longer = (planned: Planned): string => formatPercent((planned.time / stock.time - 1) * 100);

  return (
    <figure className="live on-night spread" aria-labelledby="spread-title">
      <div className="live__choices">
        <h2 id="spread-title">The same extra time, spent two ways</h2>
        <fieldset className="segments">
          <legend className="sr-only">Print</legend>
          {(Object.keys(PRINTS) as PrintId[]).map((id) => (
            <label key={id}>
              <input className="sr-only" type="radio" name="spread-print" checked={print === id} onChange={() => setPrint(id)} />
              <span>{PRINTS[id].name}</span>
            </label>
          ))}
        </fieldset>
      </div>
      <p className="spread__found" aria-live="polite">
        With the printer's speed set to {alike}&nbsp;%, this print takes {longer(speed[alike])} longer and {formatPercent((speed[alike].jolts / stock.jolts) * 100)} of its jolts are left. With Hush at Night it takes{' '}
        {longer(file.night)} longer and {file.night.jolts === 0 ? 'none are left' : `${formatPercent((file.night.jolts / stock.jolts) * 100)} are left`}.
      </p>

      <div className="spread__plot" aria-hidden="true">
        <span className="spread__y">Jolts left</span>
        {[1, 0.5, 0].map((share) => (
          <span key={share} className="spread__line" style={{ top: `${(1 - share) * 100}%` }}>
            <span>{share * 100} %</span>
          </span>
        ))}
        {ticks.map((share) => (
          <span key={share} className="spread__tick" style={{ left: `${(share / widest) * 100}%` }}>
            {share === 0 ? 'As sliced' : `+${Math.round(share * 100)} %`}
          </span>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
          <polyline className="spread__slider" points={line(slider)} />
          <polyline className="spread__hush" points={line([slider[0]!, ...hush])} />
        </svg>
        {[...slider, slicer, ...hush].map((dot) => (
          <span key={dot.key} className={`spread__dot spread__dot--${dot.look} spread__dot--${dot.side}${dot.x > widest / 2 ? ' spread__dot--late' : ''}`} style={at(dot)}>
            {dot.quietly ? null : <b>{dot.label}</b>}
            <span className="spread__tip">
              {dot.quietly ? `${dot.label}: ` : ''}
              {inWords(dot)}
            </span>
          </span>
        ))}
      </div>
      <figcaption>
        <ul className="moves__legend">
          <li>
            <span className="moves__dot spread__key--normal" /> Speed setting, on the printer
          </li>
          <li>
            <span className="moves__dot spread__key--slicer" /> Night's speeds typed into the slicer, accelerations left alone
          </li>
          <li>
            {QUIET_LEVELS.map((level) => (
              <span key={level} className={`moves__dot level-fill--${level}`} />
            ))}{' '}
            Hush on the file
          </li>
        </ul>
        <p>
          A jolt is a start or stop that changes the head's speed by more than 100 mm/s at more than 5,000 mm/s². The speed setting lowers the first number and never the second, so the jolts stay until every move is
          slow.
        </p>
      </figcaption>
      <div className="sr-only">
      <table>
        <caption>{PRINTS[print].name}: how much longer each way takes, and the jolts that are left</caption>
        <thead>
          <tr>
            <th scope="col">Way</th>
            <th scope="col">Time and jolts</th>
          </tr>
        </thead>
        <tbody>
          {[...slider, slicer, ...hush].map((dot) => (
            <tr key={dot.key}>
              <th scope="row">{slider.includes(dot) && dot.key !== 'stock' ? `Speed setting at ${dot.label}` : hush.includes(dot) ? `Hush, ${dot.label}` : dot.label}</th>
              <td>{inWords(dot)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </figure>
  );
}
