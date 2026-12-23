import { useMemo, useState } from 'react';
import type { Recording } from '@u1-hush/acoustics';
import { formatNumber } from '../lib/format';
import { NO_CONDITIONS, type Conditions } from './conditions';
import { CopyResult } from './CopyResult';
import { recordingFileName } from './files';
import { conditionsApart, severalChanged } from './history';
import { pictureOfChange } from './picture';
import { SharePicture } from './SharePicture';
import { SidesTable } from './SideBySide';
import { changeBars, changeCautions, changeHeadline, changeSentences, changeText, speedChange, whatChanged, type ChangeBar } from './speedchange';

export interface Checked {
  recording: Recording;
  conditions?: Conditions;
}

/** Two speed checks held against each other: did the mat, the paver or the other feet help? */
export function SpeedChangeView({ first, second }: { first: Checked; second: Checked }) {
  const [saidA, saidB] = [first.conditions ?? NO_CONDITIONS, second.conditions ?? NO_CONDITIONS];
  const change = useMemo(() => speedChange(first.recording, saidA, second.recording, saidB), [first.recording, saidA, second.recording, saidB]);
  const [changed, setChanged] = useState(() => whatChanged(saidA, saidB));
  const picture = useMemo(() => pictureOfChange(change, changed), [change, changed]);
  const rows = conditionsApart(saidA, saidB);
  const several = severalChanged(rows);
  return (
    <div className="hm-result" data-speed-change={change.contrast ? 'compared' : 'refused'}>
      {change.simulated ? (
        <p className="hm-simulated">
          <strong>Simulated recordings. Not a printer.</strong> Made-up levels, put through the real analysis to show what a result looks like.
        </p>
      ) : null}
      <div className="hm-figure">
        <p className="hm-figure__label">The second check against the first</p>
        <p className="hm-night__headline">{changeHeadline(change)}</p>
      </div>
      {changeSentences(change).map((line) => (
        <p key={line}>{line}</p>
      ))}
      {several ? <p>{several}</p> : null}
      {change.contrast ? (
        <>
          <ul className="legend" aria-label="Legend">
            <li>
              <span className="legend__swatch hm-pairs__before" aria-hidden="true" /> First
            </li>
            <li>
              <span className="legend__swatch hm-pairs__after" aria-hidden="true" /> Second
            </li>
          </ul>
          <Pairs caption="Each speed, before and after" unit="mm/s" bars={changeBars(change, 'speeds')} />
          <Pairs caption="Each acceleration, at 200 mm/s" unit="mm/s²" bars={changeBars(change, 'accels')} />
          <p className="small muted">The moves alone, in decibels above the printer at rest. A change in grey can be chance.</p>
          <div className="hm-cautions">
            <h3>Reservations</h3>
            <ul>
              {changeCautions(change).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
          <div className="hm-conditions">
            <label>
              What did you change?
              <input type="text" value={changed} placeholder="A paver on a rubber mat under the printer" maxLength={120} autoComplete="off" onChange={(e) => setChanged(e.currentTarget.value)} />
            </label>
          </div>
          <CopyResult text={changeText(change, changed)} level={null} form={false} />
          <div className="hm-actions">
            <SharePicture picture={picture} name={recordingFileName(second.recording, 'before-after', 'png')} />
          </div>
        </>
      ) : null}
      {rows.length > 0 ? <SidesTable rows={rows} /> : null}
    </div>
  );
}

/** Two bars for every step, on one scale, and the change as a number. */
function Pairs({ caption, unit, bars }: { caption: string; unit: string; bars: readonly ChangeBar[] }) {
  const most = Math.max(10, ...bars.flatMap((bar) => [bar.before, bar.after]));
  if (bars.length === 0) return null;
  return (
    <table className="hm-bars hm-pairs">
      <caption>{caption}</caption>
      <thead className="sr-only">
        <tr>
          <th scope="col">{unit}</th>
          <th scope="col">First and second, above rest</th>
          <th scope="col">Change</th>
        </tr>
      </thead>
      <tbody>
        {bars.map((bar) => (
          <tr key={bar.value}>
            <th scope="row" className="hm-num">
              {formatNumber(bar.value)} <span>{unit}</span>
            </th>
            <td className="hm-pairs__bars">
              <span className="sr-only">
                {bar.before.toFixed(0)} dB, then {bar.after.toFixed(0)} dB
              </span>
              <span className="hm-pairs__before" style={{ width: `${(100 * bar.before) / most}%` }} aria-hidden="true" />
              <span className="hm-pairs__after" style={{ width: `${(100 * bar.after) / most}%` }} aria-hidden="true" />
            </td>
            <td className={`hm-num hm-pairs__change${bar.clear ? (bar.db < 0 ? ' is-quieter' : ' is-louder') : ''}`}>
              {bar.db < 0 ? '−' : '+'}
              {Math.abs(bar.db).toFixed(1)} dB
              {bar.clear ? null : <span className="sr-only">, can be chance</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
