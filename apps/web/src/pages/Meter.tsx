import { useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { Notice } from '../components/Notice';
import { CheckIcon, DownloadIcon, MicIcon } from '../components/icons';
import { decodePlan, planTotals, SAMPLE_MODE, segmentAt, type PlanTimeline } from '../engine';
import { formatDuration, formatElapsed } from '../lib/format';
import { levelKey, levelName } from '../lib/levels';
import { PATHS, planFromRoute, type Route } from '../lib/route';
import { meterAdapter, NOT_CONNECTED_MESSAGE, type LevelReading, type MeterInput, type MeterRecording } from '../meter/adapter';
import {
  describeMicrophoneError,
  INITIAL_METER_STATE,
  meterReducer,
  stepStatus,
  type MeterState,
  type MeterStep,
  type StepStatus,
} from '../meter/session';

type PlanState =
  | { status: 'none' }
  | { status: 'ready'; timeline: PlanTimeline }
  | { status: 'unreadable'; message: string };

function readPlan(encoded: string | null): PlanState {
  if (encoded === null) return { status: 'none' };
  try {
    return { status: 'ready', timeline: decodePlan(encoded) };
  } catch (error) {
    return { status: 'unreadable', message: error instanceof Error ? error.message : String(error) };
  }
}

function usePlan(route: Route): PlanState {
  const encoded = planFromRoute(route);
  return useMemo(() => readPlan(encoded), [encoded]);
}

/** Keep the screen awake while a recording runs. Browsers drop the lock when the tab is hidden, so it is taken again on return. */
function useWakeLock(active: boolean): 'held' | 'unsupported' | 'off' {
  const [status, setStatus] = useState<'held' | 'unsupported' | 'off'>('off');
  useEffect(() => {
    if (!active) {
      setStatus('off');
      return;
    }
    if (!('wakeLock' in navigator)) {
      setStatus('unsupported');
      return;
    }
    let sentinel: WakeLockSentinel | null = null;
    let live = true;
    const take = (): void => {
      navigator.wakeLock.request('screen').then(
        (lock) => {
          if (!live) {
            void lock.release();
            return;
          }
          sentinel = lock;
          setStatus('held');
        },
        () => live && setStatus('unsupported'),
      );
    };
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') take();
    };
    take();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', onVisible);
      void sentinel?.release();
    };
  }, [active]);
  return status;
}

export function MeterPage({ route }: { route: Route }) {
  const plan = usePlan(route);
  const timeline = plan.status === 'ready' ? plan.timeline : null;
  const [state, dispatch] = useReducer(meterReducer, INITIAL_METER_STATE);
  const [reading, setReading] = useState<LevelReading | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const input = useRef<MeterInput | null>(null);
  const connected = meterAdapter.connected;
  const recording = state.phase === 'recording' || state.phase === 'stopping';
  const wakeLock = useWakeLock(recording);

  useEffect(
    () => () => {
      input.current?.close();
      input.current = null;
    },
    [],
  );

  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [recording]);

  const openMicrophone = (): void => {
    dispatch({ type: 'request' });
    meterAdapter.open().then(
      (opened) => {
        input.current = opened;
        opened.onLevel(setReading);
        dispatch({ type: 'opened' });
        opened.check().then(
          (check) => dispatch({ type: 'checked', check }),
          (error: unknown) => dispatch({ type: 'failed', message: describeMicrophoneError(error) }),
        );
      },
      (error: unknown) => dispatch({ type: 'blocked', message: describeMicrophoneError(error) }),
    );
  };

  const startRecording = (): void => {
    if (!input.current) return;
    input.current.startRecording(timeline);
    const at = Date.now();
    setNow(at);
    dispatch({ type: 'record', at });
  };

  const stopRecording = (): void => {
    if (!input.current) return;
    dispatch({ type: 'stop' });
    input.current.stopRecording().then(
      (result) => dispatch({ type: 'finished', recording: result }),
      (error: unknown) => dispatch({ type: 'failed', message: describeMicrophoneError(error) }),
    );
  };

  const reset = (): void => {
    input.current?.close();
    input.current = null;
    setReading(null);
    dispatch({ type: 'reset' });
  };

  const elapsed = recording ? Math.max(0, (now - state.startedAt) / 1000) : 0;
  const current = timeline && recording ? segmentAt(timeline, elapsed) : null;

  return (
    <section className="page page--narrow meter">
      <header className="page__head">
        <h1>Noise meter</h1>
        <p className="lede">
          Use a phone to measure a print, and compare the quiet stretches with the normal ones. The sound is analysed on the
          phone, and nothing is uploaded.
        </p>
      </header>

      {connected ? null : (
        <Notice tone="warning" title={NOT_CONNECTED_MESSAGE}>
          The measurement library is not part of this build yet, so this page cannot take readings. The steps below show
          how a measurement will run. No number on this page is a reading.
        </Notice>
      )}

      <PlanPanel plan={plan} />

      <ol className="meter-steps">
        <Step number={1} title="Allow the microphone" status={stepStatus(state, 'microphone')}>
          <p>
            The meter needs the microphone to hear the printer. The browser will ask for permission. Hush works out how
            loud the sound is, on the phone.
          </p>
          <MicrophoneStep state={state} reading={reading} connected={connected} onOpen={openMicrophone} />
        </Step>

        <Step number={2} title="Place the phone" status={stepStatus(state, 'placement')}>
          <ul className="placement">
            <li>
              <strong>About 1 m from the printer.</strong> On a table or a shelf, not on the printer and not on the same
              surface if it shakes.
            </li>
            <li>
              <strong>The same spot for the whole print.</strong> A phone that moves changes the reading more than the
              printer does.
            </li>
            <li>
              <strong>Microphone towards the printer, nothing covering it.</strong> Take the phone out of a thick case.
            </li>
            <li>
              <strong>Screen on.</strong> Plug the phone in. The meter keeps the screen awake where the browser allows it.
            </li>
            <li>
              <strong>A quiet room.</strong> Close the door and switch off music, fans and the television.
            </li>
          </ul>
          {state.phase === 'ready' && !state.check.ok ? (
            <Notice tone="warning" title="The microphone check found a problem.">
              <ul>
                {state.check.problems.map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
              </ul>
            </Notice>
          ) : null}
        </Step>

        <Step number={3} title="Record the print" status={stepStatus(state, 'record')}>
          <p>
            Start recording at the moment the print starts, so the meter's clock matches the schedule. Leave the page
            open until the print ends.
          </p>
          {recording ? (
            <div className="live" aria-live="off">
              <LevelBar reading={reading} />
              <dl className="live__facts">
                <div>
                  <dt>Elapsed</dt>
                  <dd className="mono">{formatElapsed(elapsed)}</dd>
                </div>
                <div>
                  <dt>Now printing</dt>
                  <dd>{current ? (current.segment.quiet ? `${levelName(current.segment.level)} (quiet)` : 'Normal') : timeline ? 'Past the planned end' : 'No schedule loaded'}</dd>
                </div>
                <div>
                  <dt>Screen</dt>
                  <dd>{wakeLock === 'held' ? 'Kept awake' : 'Keep it on yourself'}</dd>
                </div>
              </dl>
              <button type="button" className="button button--primary button--large" disabled={state.phase === 'stopping'} onClick={stopRecording}>
                {state.phase === 'stopping' ? 'Finishing' : 'Stop recording'}
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="button button--primary button--large"
              disabled={state.phase !== 'ready'}
              onClick={startRecording}
            >
              Start recording
            </button>
          )}
        </Step>

        <Step number={4} title="Result" status={stepStatus(state, 'result')}>
          {state.phase === 'finished' ? (
            <ResultCard recording={state.recording} onReset={reset} />
          ) : (
            <p>
              When you stop, the meter shows the level of the quiet stretches and of the normal ones, and the difference
              between them in decibels. You can export the readings as a file.
            </p>
          )}
        </Step>
      </ol>

      {state.phase === 'failed' ? (
        <Notice tone="error" title="The measurement stopped." action={<button type="button" className="button button--small" onClick={reset}>Start over</button>}>
          {state.message}
        </Notice>
      ) : null}

      <section className="panel">
        <h2>What the number means</h2>
        <p>
          Phone microphones are not calibrated, so the meter does not show a true sound level. It shows decibels relative
          to this phone. The difference between two stretches on the same phone, in the same spot, is a real difference
          in decibels, and that difference is what the meter reports.
        </p>
        <p>
          For a like-for-like comparison, make the quiet file with <a href={`#${PATHS.quiet}`}>A/B test mode</a>. The
          print then alternates between quiet and normal, and one recording covers both.
        </p>
      </section>
    </section>
  );
}

function Step({ number, title, status, children }: { number: number; title: string; status: StepStatus; children: ReactNode }) {
  return (
    <li className={`meter-step meter-step--${status}`} aria-current={status === 'active' ? 'step' : undefined}>
      <h2 className="meter-step__title">
        <span className="step__number" aria-hidden="true">
          {status === 'done' ? <CheckIcon size={16} /> : number}
        </span>
        {title}
        {status === 'done' ? <span className="sr-only"> (done)</span> : null}
      </h2>
      <div className="meter-step__body">{children}</div>
    </li>
  );
}

function MicrophoneStep({
  state,
  reading,
  connected,
  onOpen,
}: {
  state: MeterState;
  reading: LevelReading | null;
  connected: boolean;
  onOpen: () => void;
}) {
  const canAsk = state.phase === 'idle' || state.phase === 'blocked' || state.phase === 'failed';
  return (
    <>
      {canAsk || state.phase === 'requesting' ? (
        <button type="button" className="button button--primary" disabled={!connected || state.phase === 'requesting'} onClick={onOpen}>
          <MicIcon size={18} /> {state.phase === 'requesting' ? 'Waiting for permission' : 'Allow microphone'}
        </button>
      ) : null}
      {!connected ? <p className="muted small">Not available: {NOT_CONNECTED_MESSAGE.toLowerCase()}.</p> : null}
      {state.phase === 'blocked' ? <Notice tone="error">{state.message}</Notice> : null}
      {state.phase === 'checking' ? (
        <div className="live">
          <p role="status">Checking the microphone. Stay quiet for a few seconds.</p>
          <LevelBar reading={reading} />
        </div>
      ) : null}
      {state.phase === 'ready' ? (
        <div className="live">
          <p role="status">{state.check.ok ? 'The microphone is working.' : 'The microphone is open, with a problem listed in the next step.'}</p>
          <LevelBar reading={reading} />
        </div>
      ) : null}
    </>
  );
}

/** Relative decibels shown from this floor up to 0 (full scale). */
const BAR_FLOOR_DB = -80;

function LevelBar({ reading }: { reading: LevelReading | null }) {
  const fraction = reading ? Math.min(1, Math.max(0, (reading.dbRelative - BAR_FLOOR_DB) / -BAR_FLOOR_DB)) : 0;
  return (
    <div className="level-bar">
      <p className="level-bar__value mono">
        {reading ? reading.dbRelative.toFixed(1) : '--'}
        <span className="level-bar__unit"> dB relative to this phone</span>
      </p>
      <div
        className="level-bar__track"
        role="meter"
        aria-label="Live level"
        aria-valuemin={BAR_FLOOR_DB}
        aria-valuemax={0}
        aria-valuenow={reading ? Math.round(reading.dbRelative) : undefined}
        aria-valuetext={reading ? `${reading.dbRelative.toFixed(1)} decibels relative to this phone` : 'No reading'}
      >
        <div className="level-bar__fill" style={{ width: `${fraction * 100}%` }} />
      </div>
      {reading?.clipping ? (
        <p className="level-bar__clip">
          <span className="sr-only">Warning: </span>The input is clipping. Move the phone further from the printer.
        </p>
      ) : null}
    </div>
  );
}

function ResultCard({ recording, onReset }: { recording: MeterRecording; onReset: () => void }) {
  const save = (): void => {
    const { blob, fileName } = recording.exportFile();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    // Revoked on the next task, after the browser has started the download.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  const difference = recording.differenceDb;
  return (
    <div className="meter-result">
      <p className="eyebrow">Measured on this phone</p>
      {difference !== null ? (
        <p className="meter-result__headline">
          <span className="mono">{Math.abs(difference).toFixed(1)} dB</span>{' '}
          {Math.abs(difference) < 0.5 ? 'no clear difference' : difference < 0 ? 'lower in the quiet stretches' : 'higher in the quiet stretches'}
        </p>
      ) : (
        <p className="meter-result__headline">Recorded {formatDuration(recording.durationSeconds)}</p>
      )}
      <table className="data-table">
        <caption className="sr-only">Level of each kind of stretch</caption>
        <thead>
          <tr>
            <th scope="col">Stretch</th>
            <th scope="col" className="num">
              Time
            </th>
            <th scope="col" className="num">
              Level, dB relative
            </th>
          </tr>
        </thead>
        <tbody>
          {recording.stretches.map((stretch) => (
            <tr key={`${stretch.level}-${stretch.quiet}`}>
              <th scope="row">{stretch.quiet ? `${levelName(stretch.level)} (quiet)` : 'Normal'}</th>
              <td className="num">{formatDuration(stretch.seconds)}</td>
              <td className="num">{stretch.leqDbRelative.toFixed(1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {difference === null ? (
        <p className="muted small">
          This recording did not cover both quiet and normal stretches, so there is no difference to report.
        </p>
      ) : null}
      <div className="result__actions">
        <button type="button" className="button" onClick={save}>
          <DownloadIcon size={18} /> Export the readings
        </button>
        <button type="button" className="button button--quiet" onClick={onReset}>
          Measure again
        </button>
      </div>
    </div>
  );
}

const ROWS_SHOWN = 8;

function PlanPanel({ plan }: { plan: PlanState }) {
  if (plan.status === 'none') {
    return (
      <section className="panel">
        <h2>This print's schedule</h2>
        <p>
          No schedule is loaded. To load one, <a href={`#${PATHS.quiet}`}>make a quiet file</a> with A/B test mode and scan
          the QR code on its result with this phone. The meter then knows which blocks are quiet and which are normal.
        </p>
      </section>
    );
  }
  if (plan.status === 'unreadable') {
    return (
      <section className="panel">
        <h2>This print's schedule</h2>
        <Notice tone="error" title="The schedule in this link could not be read.">
          {plan.message} Scan the QR code again, or copy the whole link.
        </Notice>
      </section>
    );
  }

  const { timeline } = plan;
  const totals = planTotals(timeline);
  const quietBlocks = timeline.segments.filter((s) => s.quiet).length;
  const normalBlocks = timeline.segments.length - quietBlocks;
  const levels = Array.from(new Set(timeline.segments.map((s) => s.level)));
  const rows = timeline.segments.map((segment, i) => (
    <tr key={segment.start}>
      <th scope="row" className="num">
        {i + 1}
      </th>
      <td>
        <span className={`legend__swatch level-fill--${levelKey(segment.level)}`} aria-hidden="true" />{' '}
        {segment.quiet ? `${levelName(segment.level)} (quiet)` : 'Normal'}
      </td>
      <td className="num">{formatElapsed(segment.start)}</td>
      <td className="num">{formatElapsed(segment.end)}</td>
      <td className="num">{formatDuration(segment.end - segment.start)}</td>
    </tr>
  ));
  const head = (
    <thead>
      <tr>
        <th scope="col" className="num">
          Block
        </th>
        <th scope="col">Mode</th>
        <th scope="col" className="num">
          From
        </th>
        <th scope="col" className="num">
          To
        </th>
        <th scope="col" className="num">
          Length
        </th>
      </tr>
    </thead>
  );

  return (
    <section className="panel">
      <h2>This print's schedule</h2>
      {SAMPLE_MODE ? (
        <p>
          <span className="tag tag--sample">Sample data</span>
        </p>
      ) : null}
      <p>
        Predicted length {formatDuration(timeline.totalSeconds)}: <strong>{formatDuration(totals.quiet)}</strong> quiet in{' '}
        {quietBlocks} {quietBlocks === 1 ? 'block' : 'blocks'}, <strong>{formatDuration(totals.normal)}</strong> normal in{' '}
        {normalBlocks} {normalBlocks === 1 ? 'block' : 'blocks'}. Times count from the moment the print starts.
      </p>
      <div className="plan-strip" aria-hidden="true">
        {timeline.segments.map((segment) => (
          <span
            key={segment.start}
            className={`level-fill--${levelKey(segment.level)}`}
            style={{ flexGrow: Math.max(1, segment.end - segment.start) }}
          />
        ))}
      </div>
      <ul className="legend" aria-label="Legend">
        {levels.map((level) => (
          <li key={level}>
            <span className={`legend__swatch level-fill--${levelKey(level)}`} aria-hidden="true" />
            {level === 'normal' ? 'Normal' : `${levelName(level)} (quiet)`}
          </li>
        ))}
      </ul>
      <div className="table-scroll">
        <table className="data-table">
          <caption className="sr-only">Blocks of the print, counted from its start</caption>
          {head}
          <tbody>{rows.slice(0, ROWS_SHOWN)}</tbody>
        </table>
      </div>
      {rows.length > ROWS_SHOWN ? (
        <details className="disclosure">
          <summary>All {rows.length} blocks</summary>
          <div className="table-scroll">
            <table className="data-table">
              <caption className="sr-only">Every block of the print</caption>
              {head}
              <tbody>{rows}</tbody>
            </table>
          </div>
        </details>
      ) : null}
    </section>
  );
}
