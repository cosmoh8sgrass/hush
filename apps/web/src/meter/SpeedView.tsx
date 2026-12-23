import { useCallback, useMemo } from 'react';
import type { CheckedStep, Recording } from '@u1-hush/acoustics';
import { bandsText, LEVELS } from '@u1-hush/core';
import { ArrowRightIcon } from '../components/icons';
import { Notice } from '../components/Notice';
import { formatElapsed, formatNumber } from '../lib/format';
import { foundLink } from '../pages/tool/settings';
import type { Conditions } from './conditions';
import { CopyResult } from './CopyResult';
import { Keep, type KeepAs } from './Keep';
import { pictureOfSpeeds } from './picture';
import { speedResultText } from './send';
import { loudBands, NOT_HEARD, speedBars, speedCautions, speedHeadline, speedOutcome, speedSentences, type SpeedBar } from './speedwords';

/** How loud each speed is on this printer, and what to do with it. */
export function SpeedView({ recording, keep, onKept, onAgain }: { recording: Recording; keep: KeepAs | null; onKept?: () => void; onAgain?: (compare: boolean) => void }) {
  const outcome = useMemo(() => speedOutcome(recording, recording.plan!), [recording]);
  const recordings = useMemo(() => [recording], [recording]);
  const picture = useCallback((conditions: Conditions) => pictureOfSpeeds(outcome, conditions), [outcome]);
  const { result, simulated } = outcome;
  const bars = speedBars(outcome);
  const bands = loudBands(outcome);
  const picked = bars.find((bar) => bar.picked);
  /** Null when the Night level has the same limit. */
  const travel = picked && picked.value !== LEVELS.night.travelSpeed ? picked.value : null;

  if (!result) {
    return (
      <div className="hm-result" data-speeds="none">
        <NotFound recording={recording} />
        {onAgain ? (
          <div className="hm-actions">
            <button type="button" className="button button--large" onClick={() => onAgain(false)}>
              Run it again
            </button>
          </div>
        ) : null}
      </div>
    );
  }
  return (
    <div className="hm-result" data-speeds={bars.length} data-pick={picked?.value ?? ''}>
      {simulated ? (
        <p className="hm-simulated">
          <strong>Simulated recording. Not a printer.</strong> Made-up levels, put through the real analysis to show what a result looks like.
        </p>
      ) : null}
      <div className="hm-figure">
        <p className="hm-figure__label">The toolhead in the air, on this printer</p>
        <p className="hm-night__headline">{speedHeadline(outcome)}</p>
      </div>
      {speedSentences(outcome).map((line) => (
        <p key={line}>{line}</p>
      ))}
      <Bars caption="How loud each speed is" unit="mm/s" bars={bars} />
      <Bars caption="How loud each acceleration is, at 200 mm/s" unit="mm/s²" bars={barsOf(result.accels, result.stillDb)} />
      <p className="small muted">Decibels above the printer standing still. About 10 dB more sounds roughly twice as loud.</p>
      {travel !== null || bands.length > 0 ? (
        <div className="hm-callout">
          <p>
            <strong>Use what you found.</strong>{' '}
            {bands.length > 0 ? `Hush can keep every move out of ${bandsText(bands)} mm/s: what would run in between runs at the slower end. ` : ''}
            {travel !== null ? `It sets your travel limit to ${travel} mm/s; the Night level has ${LEVELS.night.travelSpeed}. ` : ''}
            Your other settings stay as they are.
          </p>
          <a
            className="button button--primary button--large hm-wide"
            href={foundLink(location.href, { ...(travel === null ? {} : { travelSpeed: travel }), ...(bands.length === 0 ? {} : { avoidSpeeds: bands }) }, Date.now())}
          >
            Quiet a file for this printer <ArrowRightIcon size={18} />
          </a>
        </div>
      ) : picked ? (
        <p>
          <strong>Nothing to change:</strong> the Night level holds travel moves to {picked.value} mm/s already, and no speed stands out.
        </p>
      ) : null}
      <div className="hm-cautions">
        <h3>Reservations</h3>
        <ul>
          {speedCautions(outcome).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
      {simulated ? null : (
        <Keep as={keep} recordings={recordings} labels={['speeds']} headline={speedHeadline(outcome)} picture={picture} onKept={onKept}>
          {(conditions) => <CopyResult text={speedResultText(outcome, conditions)} level={null} form={false} />}
        </Keep>
      )}
      {onAgain ? (
        <div className="hm-callout">
          <p>
            <strong>Does a mat, a paver or another set of feet help?</strong> Mark the spot where the phone lies, change that one thing and run the check again. The meter then shows what it
            did, speed by speed.
          </p>
          <div className="hm-actions">
            <button type="button" className="button button--large" onClick={() => onAgain(true)}>
              Change one thing and compare
            </button>
            <button type="button" className="button button--quiet button--large" onClick={() => onAgain(false)}>
              Just run it again
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

const barsOf = (steps: readonly CheckedStep[], stillDb: number): SpeedBar[] =>
  steps.map(({ value, db, unsure }) => ({ value, db: Math.max(0, db - stillDb), loud: false, picked: false, unsure }));

/** The table is the chart: every row says its number, and its bar is on one scale with the others. */
function Bars({ caption, unit, bars }: { caption: string; unit: string; bars: readonly SpeedBar[] }) {
  const most = Math.max(10, ...bars.map((bar) => bar.db));
  if (bars.length === 0) return null;
  return (
    <table className="hm-bars">
      <caption>{caption}</caption>
      <thead className="sr-only">
        <tr>
          <th scope="col">{unit}</th>
          <th scope="col">Above standing still</th>
          <th scope="col">Note</th>
        </tr>
      </thead>
      <tbody>
        {bars.map((bar) => (
          <tr key={bar.value} className={bar.picked ? 'hm-bars--picked' : bar.loud ? 'hm-bars--loud' : undefined}>
            <th scope="row" className="hm-num">
              {formatNumber(bar.value)} <span>{unit}</span>
            </th>
            <td className="hm-bars__level">
              <span className="hm-bars__bar" style={{ width: `${(100 * bar.db) / most}%` }} aria-hidden="true" />
              <span className="hm-num">{bar.db.toFixed(0)} dB</span>
            </td>
            <td className="hm-bars__note">{[bar.picked ? 'Quiet pick' : '', bar.loud ? 'Loud for its speed' : '', bar.unsure ? 'Unsure' : ''].filter(Boolean).join(', ')}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** What to look at when the pattern was not in the recording. */
function NotFound({ recording }: { recording: Recording }) {
  const { totalSeconds } = recording.plan!;
  return (
    <Notice tone="warning" title="The check was not found in this recording.">
      {recording.durationSeconds < totalSeconds ? (
        <p>
          The recording is {formatElapsed(recording.durationSeconds)} long, and the check alone takes {formatElapsed(totalSeconds)}.
        </p>
      ) : null}
      <p>One of these is the usual reason:</p>
      <ul>
        {NOT_HEARD.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </Notice>
  );
}
