import { useCallback, useMemo, useState } from 'react';
import { decodePlan, summariseNight, type PlanTimeline, type Recording } from '@u1-hush/acoustics';
import { Notice } from '../components/Notice';
import { formatDuration } from '../lib/format';
import { NightChart } from './NightChart';
import type { Conditions } from './conditions';
import { CopyResult } from './CopyResult';
import { Keep, type KeepAs } from './Keep';
import { momentSoundText } from './kindwords';
import { clockAt, momentLength, nightHeadline, nightSentence, partName, placeText } from './nightwords';
import { clockOfMark, marksFromClock } from './printclock';
import { pictureOfNight } from './picture';
import { nightText } from './send';

const db = (value: number): string => `${Math.max(0, Math.round(value))} dB`;

/** A finished night: when it was loud, and what the print was doing then. */
export function NightView({ recording, keep, onKept, onChange, onAgain }: { recording: Recording; keep: KeepAs | null; onKept?: () => void; onChange: (recording: Recording) => void; onAgain?: () => void }) {
  const summary = useMemo(() => summariseNight(recording, recording.plan), [recording]);
  const { plan } = recording;
  const recordings = useMemo(() => [recording], [recording]);
  const picture = useCallback((conditions: Conditions) => pictureOfNight(summary, recording, conditions), [summary, recording]);
  const placed = summary.moments.some((m) => m.place !== null);
  const [from, to] = summary.range;
  const hours = summary.listenedSeconds / 3600;
  return (
    <div className="hm-result" data-night={summary.moments.length}>
      <div className="hm-figure">
        <p className="hm-figure__label">
          {clockAt(recording, 0)} to {clockAt(recording, recording.durationSeconds)}
        </p>
        <p className="hm-night__headline">{nightHeadline(summary, recording)}</p>
        <p className="hm-meaning">{nightSentence(summary)} About 10 dB more sounds roughly twice as loud.</p>
      </div>
      {summary.quietDb === summary.quietDb ? <NightChart summary={summary} recording={recording} /> : null}

      {summary.moments.length > 0 ? (
        <section className="hm-moments">
          <h3>What stood out</h3>
          <ol>
            {summary.moments.map((m) => (
              <li key={m.at}>
                <strong>
                  {clockAt(recording, m.at)}, {db(m.aboveQuietDb)} above the quiet
                </strong>
                <span>
                  {momentLength(m)}{momentSoundText(m.sound)}.{m.place ? ` The print: ${placeText(m.place)}.` : ''}
                </span>
              </li>
            ))}
          </ol>
          <p className="small muted">
            The phone hears a level and a pitch, not what made them: a car, a door or a voice counts too.{' '}
            {summary.handled > 0 ? `Not listed: ${summary.handled === 1 ? 'a moment' : `${summary.handled} moments`} in which the phone itself was moved. ` : ''}
            {placed ? 'The layers are worked out from the predicted times, so they get less exact the longer after the first layer.' : ''}
          </p>
        </section>
      ) : null}

      <PrintTimes recording={recording} plan={plan ?? null} onChange={onChange} />

      {summary.parts && summary.parts.length > 1 ? (
        <div className="table-scroll">
          <table className="data-table">
            <caption>How loud each part of the print was</caption>
            <thead>
              <tr>
                <th scope="col">Part</th>
                <th scope="col" className="num">
                  Time
                </th>
                <th scope="col" className="num">
                  Above the quiet
                </th>
              </tr>
            </thead>
            <tbody>
              {summary.parts.map((p) => (
                <tr key={p.name}>
                  <th scope="row">{partName(p.name)}</th>
                  <td className="num">{formatDuration(60 * p.minutes)}</td>
                  <td className="num">{db(p.aboveQuietDb)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small muted">Not a comparison of levels: each part prints different layers. The quick test or an A/B test print compares.</p>
        </div>
      ) : null}

      <dl className="hm-facts">
        <div>
          <dt>Listened</dt>
          <dd>
            {formatDuration(summary.listenedSeconds)}, {summary.missingSeconds > 1 ? `${formatDuration(summary.missingSeconds)} missing` : 'nothing missing'}
          </dd>
        </div>
        <div>
          <dt>Knocks</dt>
          <dd>
            {summary.knocks.length}, {hours > 0 ? (summary.knocks.length / hours).toFixed(summary.knocks.length / hours < 10 ? 1 : 0) : 0} an hour
          </dd>
        </div>
      </dl>
      <p className="small muted">
        A knock is an eighth of a second at least 6 dB above the two seconds before it. The first {formatDuration(from)} and the last {formatDuration(recording.durationSeconds - to)} are
        left out: that is you, putting the phone down and picking it up.
      </p>
      <Keep as={keep} recordings={recordings} labels={['night']} headline={nightHeadline(summary, recording)} picture={picture} onKept={onKept}>
        {(conditions) => <CopyResult text={nightText(summary, recording, conditions)} level={null} form={false} />}
      </Keep>
      {onAgain ? (
        <div className="hm-actions">
          <button type="button" className="button button--quiet button--large" onClick={onAgain}>
            Log another night
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** Lines the log up with the print, from times the owner knows in the morning. */
function PrintTimes({ recording, plan, onChange }: { recording: Recording; plan: PlanTimeline | null; onChange: (recording: Recording) => void }) {
  const [link, setLink] = useState('');
  const [firstLayer, setFirstLayer] = useState(() => (plan ? clockOfMark(recording, plan.firstLayerSeconds ?? 0) : ''));
  const [end, setEnd] = useState(() => (plan ? clockOfMark(recording, plan.totalSeconds) : ''));
  const [problem, setProblem] = useState<string | null>(null);

  const usePlan = (): void => {
    try {
      onChange({ ...recording, plan: decodePlan(link), sync: undefined });
      setProblem(null);
    } catch {
      setProblem('No plan was found in this text. Copy the whole link that Hush shows after it made the quiet file.');
    }
  };
  const useTimes = (): void => {
    if (!plan) return;
    const marks = marksFromClock(recording, plan, firstLayer, end);
    if (typeof marks === 'string') return setProblem(marks);
    setProblem(null);
    onChange({ ...recording, sync: marks });
  };

  return (
    <details className="disclosure" open={plan !== null && !recording.sync?.length}>
      <summary>{plan ? 'When the print ran' : 'Add the print, to see which layer each moment belongs to'}</summary>
      {plan ? (
        <>
          <p>
            The print was predicted to take {formatDuration(plan.totalSeconds)}. Say when its first layer started, and when it ended if you
            know: with both, the times in between are more exact.
          </p>
          <div className="hm-times">
            <label>
              First layer started
              <input type="time" value={firstLayer} onChange={(e) => setFirstLayer(e.currentTarget.value)} />
            </label>
            <label>
              Print ended
              <input type="time" value={end} onChange={(e) => setEnd(e.currentTarget.value)} />
            </label>
            <button type="button" className="button button--large" onClick={useTimes} disabled={firstLayer === '' && end === ''}>
              Use these times
            </button>
          </div>
        </>
      ) : (
        <div className="hm-times">
          <label className="hm-times__link">
            The print's meter link, from Hush's page
            <input type="text" value={link} onChange={(e) => setLink(e.currentTarget.value)} autoComplete="off" spellCheck={false} />
          </label>
          <button type="button" className="button button--large" onClick={usePlan} disabled={link.trim() === ''}>
            Use this print
          </button>
        </div>
      )}
      {problem ? <Notice tone="error">{problem}</Notice> : null}
    </details>
  );
}
