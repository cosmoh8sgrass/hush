import { useCallback } from 'react';
import { THIRD_OCTAVE_A_WEIGHTS_DB, planBlocks, type ABSpectra, type PlanTimeline } from '@u1-hush/acoustics';
import { CheckIcon, CopyIcon, InfoIcon, WarningIcon } from '../components/icons';
import { formatDuration, formatElapsed } from '../lib/format';
import { useCopy } from '../lib/hooks';
import { levelKey, levelName } from '../lib/levels';
import type { Conditions } from './conditions';
import { Keep, type KeepAs } from './Keep';
import { Kinds } from './Kinds';
import { Knocks } from './Knocks';
import type { Outcome } from './outcome';
import { pictureOf } from './picture';
import { blockerText, copyText, headline, interval, level, meaningSentence, processingText, signed, switchedByHand, timedByTap, trustSentence } from './words';

/** The bar runs from here to full scale; quieter rooms all look empty, which is fine for a live view. */
const BAR_FLOOR_DB = -90;

export function LevelMeter({ db, clipping, knocks = null }: { db: number | null; clipping: boolean; knocks?: number | null }) {
  const fraction = db === null ? 0 : Math.min(1, Math.max(0, (db - BAR_FLOOR_DB) / -BAR_FLOOR_DB));
  return (
    <div className="hm-level">
      <p className="hm-level__value">
        <span className="hm-num">{db === null ? '\u2013' : level(db)}</span>
        <span className="hm-level__unit">dBFS(A)</span>
      </p>
      <div
        className="hm-level__track"
        role="meter"
        aria-label="Sound level now"
        aria-valuemin={BAR_FLOOR_DB}
        aria-valuemax={0}
        aria-valuenow={db === null ? undefined : Math.round(db)}
        aria-valuetext={db === null ? 'No reading yet' : `${db.toFixed(1)} decibels relative to this phone`}
      >
        <div className="hm-level__fill" style={{ width: `${fraction * 100}%` }} />
      </div>
      <p className="hm-level__note">Relative to this phone, not a true sound level. Only differences count.</p>
      {knocks === null ? null : (
        <p className="hm-level__knocks">
          Knocks in the last minute: <span className="hm-num">{knocks}</span>
        </p>
      )}
      {clipping ? (
        <p className="hm-level__clip" role="alert">
          Too loud for the microphone. Move the phone further from the printer.
        </p>
      ) : null}
    </div>
  );
}

/** The plan's blocks in proportion, with a marker where the print should be now. */
export function PlanStrip({ plan, atSeconds }: { plan: PlanTimeline; atSeconds?: number | null }) {
  const blocks = planBlocks(plan);
  const total = Math.max(1, plan.totalSeconds);
  const at = atSeconds === undefined || atSeconds === null ? null : Math.min(1, Math.max(0, atSeconds / total));
  return (
    <div className="hm-strip" aria-hidden="true">
      {blocks.map((b) => (
        <span key={b.start} className={`level-fill--${levelKey(b.level)}`} style={{ left: `${(b.start / total) * 100}%`, width: `${((b.end - b.start) / total) * 100}%` }} />
      ))}
      {at === null ? null : <i className="hm-strip__now" style={{ left: `${at * 100}%` }} />}
    </div>
  );
}

export function blockLabel(level: string): string {
  return level === 'normal' ? 'Normal' : `${levelName(level)} (quiet)`;
}

function TrustIcon({ trust }: { trust: Outcome['verdict']['trust'] }) {
  if (trust === 'solid') return <CheckIcon size={20} />;
  if (trust === 'reserved') return <InfoIcon size={20} />;
  return <WarningIcon size={20} />;
}

function Facts({ outcome }: { outcome: Outcome }) {
  const { shared, verdict, result, plan } = outcome;
  const figure = verdict.figure !== null;
  const byHand = switchedByHand(outcome);
  const rows: { term: string; value: string }[] = [];
  if (figure && shared.normal && shared.quiet) {
    if (shared.kind === 'ab') {
      rows.push({ term: byHand ? 'Stretches used' : 'Blocks used', value: `${shared.normal.blocks} normal, ${shared.quiet.blocks} quiet (${shared.pairs} independent pairs)` });
    }
    rows.push({ term: 'Level on this phone', value: `normal ${level(shared.normal.leqDb)}, quiet ${level(shared.quiet.leqDb)} dBFS(A)` });
    if (!outcome.knocks && shared.normal.thumpsPerMinute !== null && shared.quiet.thumpsPerMinute !== null) {
      rows.push({ term: 'Knocks a minute', value: `normal ${shared.normal.thumpsPerMinute.toFixed(1)}, quiet ${shared.quiet.thumpsPerMinute.toFixed(1)}` });
    }
    if (byHand && plan) {
      const first = planBlocks(plan)[0];
      rows.push({ term: 'Switched by hand', value: `${shared.plan?.blocks ?? 0} stretches${first ? ` of ${Math.round(first.end - first.start)} s` : ''}, quiet side: ${levelName(shared.plan?.quietLevel ?? '')}` });
    } else if (result.kind === 'ab' && result.alignment) {
      rows.push({
        term: timedByTap(outcome) ? 'Timed by tap' : 'Print found in the sound',
        value: `started ${formatElapsed(Math.max(0, result.alignment.offsetSeconds))} into the recording, at ${Math.round(result.alignment.stretch * 100)} % of the planned time`,
      });
    }
    if (shared.backgroundDb !== null) rows.push({ term: 'Room with the printer idle', value: `${level(shared.backgroundDb)} dBFS(A)` });
  }
  const missing = verdict.missingSeconds > 0 ? `${formatDuration(verdict.missingSeconds)} missing` : 'nothing missing';
  const clipped = shared.clippedSeconds > 0 ? `, overloaded in ${shared.clippedSeconds} s` : '';
  rows.push({ term: outcome.recordings.length > 1 ? 'Recordings' : 'Recording', value: `${formatDuration(shared.durationSeconds)}, ${missing}${clipped}` });
  rows.push({ term: 'Microphone processing', value: processingText(outcome) });
  return (
    <dl className="hm-facts">
      {rows.map((row) => (
        <div key={row.term}>
          <dt>{row.term}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface ResultViewProps {
  outcome: Outcome;
  /** Null for the sample, and for a file somebody opened. */
  keep?: KeepAs | null;
  onKept?: () => void;
  /** Names for downloaded files, one per recording. */
  fileLabels: string[];
  /** The in-page sample: nothing to copy or keep. */
  sample?: boolean;
  onAgain?: () => void;
}

export function ResultView({ outcome, keep = null, onKept, fileLabels, sample = false, onAgain }: ResultViewProps) {
  const [copyState, copy] = useCopy();
  const { verdict, summary, result } = outcome;
  const figure = verdict.figure;
  const picture = useCallback((conditions: Conditions) => pictureOf(outcome, conditions), [outcome]);
  return (
    <div
      className={`hm-result hm-result--${verdict.trust}`}
      data-trust={verdict.trust}
      data-figure={figure ? figure.quietMinusNormalDb.toFixed(2) : ''}
      data-simulated={outcome.simulated ? 'yes' : 'no'}
    >
      {outcome.simulated ? (
        <p className="hm-simulated">
          <strong>Simulated recording. Not a printer.</strong> Made-up data, put through the real analysis to show what a result
          looks like. It is not a measurement, and nobody has measured a real printer with Hush yet.
        </p>
      ) : null}
      <div className="hm-figure">
        <p className="hm-figure__label">Quiet minus normal</p>
        {figure ? (
          <>
            <p className="hm-figure__value hm-num">{signed(figure.quietMinusNormalDb)} dB</p>
            <p className="hm-figure__ci">
              95 % interval: <span className="hm-num">{interval(figure.ci95)[0]}</span> to <span className="hm-num">{interval(figure.ci95)[1]}</span> dB
            </p>
          </>
        ) : (
          <p className="hm-figure__value hm-figure__value--none">Cannot tell</p>
        )}
      </div>
      <p className={`hm-trust hm-trust--${verdict.trust}`}>
        <TrustIcon trust={verdict.trust} />
        <span>{trustSentence(outcome)}</span>
      </p>
      {figure ? (
        <p className="hm-meaning">{meaningSentence(outcome)}</p>
      ) : (
        <div className="hm-why">
          <p>No figure is shown, because:</p>
          <ul>
            {verdict.blockers.map((b) => (
              <li key={b}>{blockerText(b, outcome)}</li>
            ))}
          </ul>
        </div>
      )}
      <Facts outcome={outcome} />
      {outcome.kinds ? <Kinds {...outcome.kinds} /> : null}
      {outcome.knocks ? <Knocks knocks={outcome.knocks} /> : null}
      {figure && result.spectra ? <BandChart spectra={result.spectra} /> : null}
      {figure && summary.cautions.length > 0 ? (
        <div className="hm-cautions">
          <h3>Reservations</h3>
          <ul>
            {summary.cautions.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {figure ? (
        <details className="disclosure">
          <summary>Everything the analysis found</summary>
          <ul className="hm-notes">
            {summary.notes.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </details>
      ) : null}
      {sample ? null : (
        <Keep as={keep} recordings={outcome.recordings} labels={fileLabels} headline={headline(outcome)} picture={picture} onKept={onKept}>
          {() => (
            <button type="button" className="button button--primary button--large" onClick={() => copy(copyText(outcome))}>
              <CopyIcon size={18} /> Copy result
            </button>
          )}
        </Keep>
      )}
      <p className="hm-copy-state" role="status">
        {copyState === 'copied' ? 'Copied. Paste it into the forum thread.' : copyState === 'failed' ? 'This browser did not allow copying.' : ''}
      </p>
      {sample ? null : (
        <p className="small muted">
          Copy result puts a short text on the clipboard: the figures and a result code, ready to paste into the project's forum thread.
          It holds no audio, and nothing is sent anywhere.
        </p>
      )}
      {onAgain ? (
        <div className="hm-actions">
          <button type="button" className="button button--quiet button--large" onClick={onAgain}>
            Measure again
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** Bands this far below the loudest A-weighted band of normal printing carry too little of the sound to show. */
const CHART_RANGE_DB = 30;
const OCTAVE_LABELS: Record<number, string> = { 63: '63', 125: '125', 250: '250', 500: '500', 1000: '1k', 2000: '2k', 4000: '4k', 8000: '8k' };

function hz(value: number): string {
  return value >= 1000 ? `${value / 1000} kHz` : `${value} Hz`;
}

/** Quiet minus normal per third-octave band: where in the sound the change was, as this phone heard it. */
export function BandChart({ spectra }: { spectra: ABSpectra }) {
  let loudest = -Infinity;
  spectra.normalDb.forEach((db, i) => {
    const a = db + (THIRD_OCTAVE_A_WEIGHTS_DB[i] ?? 0);
    if (a > loudest) loudest = a;
  });
  const bands = spectra.centresHz
    .map((centre, i) => ({ centre, value: 0 - spectra.reductionDb[i]!, a: spectra.normalDb[i]! + (THIRD_OCTAVE_A_WEIGHTS_DB[i] ?? 0) }))
    .filter((b) => b.value === b.value && b.a >= loudest - CHART_RANGE_DB);
  if (bands.length < 3) return null;

  const max = Math.max(1, ...bands.map((b) => b.value));
  const min = Math.min(-1, ...bands.map((b) => b.value));
  const step = max - min > 30 ? 10 : 5;
  const top = Math.ceil(max / step) * step;
  const bottom = Math.floor(min / step) * step;
  const width = 340;
  const height = 180;
  const left = 34;
  const right = 6;
  const plotTop = 8;
  const plotBottom = height - 24;
  const y = (v: number) => plotTop + ((top - v) / (top - bottom)) * (plotBottom - plotTop);
  const slot = (width - left - right) / bands.length;
  const ticks: number[] = [];
  for (let v = bottom; v <= top; v += step) ticks.push(v);

  return (
    <figure className="hm-bands">
      <figcaption>
        <strong>By pitch.</strong> Quiet minus normal in each third-octave band, low to high. Bars below the line got quieter.
        Phone microphones hear little below about 100 Hz.
      </figcaption>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Quiet minus normal for each frequency band; the table below has the numbers">
        {ticks.map((v) => (
          <g key={v}>
            <line x1={left} x2={width - right} y1={y(v)} y2={y(v)} className={v === 0 ? 'hm-bands__zero' : 'hm-bands__grid'} />
            <text x={left - 6} y={y(v) + 4} textAnchor="end" className="hm-bands__tick">
              {signed(v, 0)}
            </text>
          </g>
        ))}
        {bands.map((b, i) => {
          const x = left + i * slot + 1;
          const y0 = y(0);
          const y1 = y(b.value);
          return (
            <g key={b.centre}>
              <rect x={x} width={Math.max(1, slot - 2)} y={Math.min(y0, y1)} height={Math.max(1, Math.abs(y1 - y0))} rx={1.5} className="hm-bands__bar">
                <title>{`${hz(b.centre)}: ${signed(b.value)} dB`}</title>
              </rect>
              {OCTAVE_LABELS[b.centre] ? (
                <text x={x + slot / 2 - 1} y={height - 6} textAnchor="middle" className="hm-bands__tick">
                  {OCTAVE_LABELS[b.centre]}
                </text>
              ) : null}
            </g>
          );
        })}
        <text x={width - right} y={height - 6} textAnchor="end" className="hm-bands__tick" aria-hidden="true">
          Hz
        </text>
      </svg>
      <details className="disclosure">
        <summary>Band table</summary>
        <div className="table-scroll">
          <table className="data-table">
            <caption className="sr-only">Quiet minus normal for each band</caption>
            <thead>
              <tr>
                <th scope="col">Band</th>
                <th scope="col" className="num">
                  Quiet minus normal, dB
                </th>
              </tr>
            </thead>
            <tbody>
              {bands.map((b) => (
                <tr key={b.centre}>
                  <th scope="row">{hz(b.centre)}</th>
                  <td className="num">{signed(b.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
