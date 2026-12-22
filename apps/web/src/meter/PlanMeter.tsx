import { useEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import type { MeterSession, PlanTimeline, Recording } from '@u1-hush/acoustics';
import { Notice } from '../components/Notice';
import { CheckIcon, MicIcon } from '../components/icons';
import { formatDuration, formatElapsed } from '../lib/format';
import { describeMicrophoneError, type MicInput } from './audio';
import { autoStopAt, markPoints, nextMarkPoint, planPosition, planSecondsAt } from './clock';
import { blockLabel, LevelMeter, PlanStrip, ResultView } from './components';
import { FIRST_STEP, flowReducer, stepStatus, type FlowStep, type Mark, type PlanFlow, type StepStatus } from './flow';
import { useLive } from './live';
import { abOutcome } from './outcome';
import { checkAdvice, level } from './words';

/** A clipped second stays on screen this long, so a short overload is not missed. */
const CLIP_SHOWN_SECONDS = 10;

function Step({ step, number, title, state, done, children }: { step: FlowStep; number: number; title: string; state: PlanFlow; done?: ReactNode; children: ReactNode }) {
  const status: StepStatus = stepStatus(state, step);
  return (
    <li className={`hm-step hm-step--${status}`} aria-current={status === 'active' ? 'step' : undefined}>
      <h2 className="hm-step__title">
        <span className="hm-step__number" aria-hidden="true">
          {status === 'done' ? <CheckIcon size={16} /> : number}
        </span>
        {title}
        {status === 'done' ? <span className="sr-only"> (done)</span> : null}
      </h2>
      {status === 'active' ? <div className="hm-step__body">{children}</div> : null}
      {status === 'done' && done ? <p className="hm-step__done">{done}</p> : null}
    </li>
  );
}

/** The owner's marks as the analysis reads them: in seconds of the recording. */
function withMarks(recording: Recording, marks: readonly Mark[]): Recording {
  if (marks.length === 0) return recording;
  const start = Date.parse(recording.startedAt);
  return { ...recording, sync: marks.map((m) => ({ planSeconds: m.planSeconds, recordingSeconds: (m.at - start) / 1000 })) };
}

export function PlanMeter({ plan, mic }: { plan: PlanTimeline; mic: MicInput }) {
  const [state, dispatch] = useReducer(flowReducer, FIRST_STEP);
  const [checkDb, setCheckDb] = useState<number | null>(null);
  const [session, setSession] = useState<MeterSession | null>(null);
  const [wakeLock, setWakeLock] = useState<boolean | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const live = useLive(session);
  const stopping = useRef(false);

  const recording = state.phase === 'recording';
  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [recording]);

  const check = async (): Promise<void> => {
    try {
      mic.wake();
    } catch (error) {
      dispatch({ type: 'failed', message: describeMicrophoneError(error) });
      return;
    }
    dispatch({ type: 'open' });
    setCheckDb(null);
    try {
      await mic.open();
      dispatch({ type: 'opened' });
      const result = await mic.check(setCheckDb);
      dispatch({ type: 'checked', check: result });
    } catch (error) {
      dispatch({ type: 'failed', message: describeMicrophoneError(error) });
    }
  };

  const start = async (): Promise<void> => {
    try {
      mic.wake();
      dispatch({ type: 'start' });
      await mic.open();
      const next = mic.session(plan);
      await next.start();
      stopping.current = false;
      setSession(next);
      dispatch({ type: 'started', at: Date.now() });
      setWakeLock(await next.requestWakeLock());
    } catch (error) {
      dispatch({ type: 'failed', message: describeMicrophoneError(error) });
    }
  };

  const stop = async (): Promise<void> => {
    if (!session || stopping.current || state.phase !== 'recording') return;
    stopping.current = true;
    const { marks } = state;
    dispatch({ type: 'stop' });
    try {
      const result = withMarks(await session.stop(), marks);
      mic.close();
      setSession(null);
      // Lets "Working out the result" paint before the analysis holds the main thread.
      await new Promise((resolve) => setTimeout(resolve, 50));
      dispatch({ type: 'analysed', outcome: abOutcome(result, plan) });
    } catch (error) {
      dispatch({ type: 'failed', message: describeMicrophoneError(error) });
    }
  };

  const startOver = (): void => {
    if (session && session.state === 'running') void session.stop().catch(() => undefined);
    setSession(null);
    mic.close();
    stopping.current = false;
    dispatch({ type: 'reset' });
  };

  const marks = state.phase === 'recording' ? state.marks : [];
  const planNow = planSecondsAt(marks, now);
  const stopAt = state.phase === 'recording' ? autoStopAt(plan, state.startedAt, marks) : 0;
  useEffect(() => {
    if (state.phase === 'recording' && now >= stopAt) void stop();
  });
  const mark = (planSeconds: number): void => dispatch({ type: 'mark', mark: { planSeconds, at: Date.now() } });

  const steps = useRef<HTMLOListElement | null>(null);
  const showResult = state.phase === 'analysing' || state.phase === 'done';
  useEffect(() => {
    // The owner may have scrolled away during an hour of recording; the answer is what they came for.
    if (showResult) steps.current?.querySelector('.hm-step--active')?.scrollIntoView({ block: 'start' });
  }, [showResult]);

  const position = planNow === null ? null : planPosition(plan, planNow);
  const clipping = live.lastClipSeconds !== null && live.elapsedSeconds - live.lastClipSeconds < CLIP_SHOWN_SECONDS;
  const missing = live.gaps.reduce((sum, g) => sum + g.seconds, 0);

  return (
    <>
      <ol className="hm-steps" ref={steps}>
        <Step step="place" number={1} title="Put the phone in place" state={state} done="The phone is in place. Leave it there.">
          <ul className="hm-place">
            <li>
              <strong>About 1 m from the printer,</strong> on a shelf or a chair. Not on the printer, and not on the table it stands on.
            </li>
            <li>
              <strong>In the same spot for the whole print.</strong> Do not pick it up; moving it changes the reading more than the printer does.
            </li>
            <li>
              <strong>Microphone free.</strong> Take it out of a thick case, nothing on top.
            </li>
            <li>
              <strong>Plugged in, screen on.</strong> The meter keeps the screen awake where the browser allows it.
            </li>
            <li>
              <strong>A quiet room.</strong> Doors shut, no music or television.
            </li>
          </ul>
          <button type="button" className="button button--primary button--large hm-wide" onClick={() => void check()}>
            <MicIcon size={20} /> Check the microphone
          </button>
          <p className="small muted">The browser asks to use the microphone. The sound is turned into levels on this phone and then dropped.</p>
        </Step>

        <Step step="check" number={2} title="Check the microphone" state={state} done="Checked.">
          {state.phase === 'opening' ? <p role="status">Waiting for permission to use the microphone.</p> : null}
          {state.phase === 'checking' ? (
            <>
              <p role="status">Listening for 5 seconds. Keep still.</p>
              <LevelMeter db={checkDb} clipping={false} />
            </>
          ) : null}
          {state.phase === 'checked' ? <CheckResult state={state} onStart={() => void start()} onAgain={() => void check()} /> : null}
        </Step>

        <Step step="record" number={3} title="Record the print" state={state}>
          {state.phase === 'starting' ? <p role="status">Starting the meter.</p> : null}
          {state.phase === 'recording' ? (
            <div className="hm-live">
              <MarkPanel plan={plan} planNow={planNow} marks={marks} onMark={mark} onUndo={() => dispatch({ type: 'undo-mark' })} />
              <LevelMeter db={live.db} clipping={clipping} />
              <PlanStrip plan={plan} atSeconds={planNow} />
              <dl className="hm-facts hm-facts--live">
                <div>
                  <dt>Listening for</dt>
                  <dd className="mono">{formatElapsed(live.elapsedSeconds)}</dd>
                </div>
                <div>
                  <dt>Printing now, going by the plan</dt>
                  <dd>
                    {position === null
                      ? 'Waiting for the first layer'
                      : position.state === 'in'
                        ? `${blockLabel(position.block.level)}: block ${position.index + 1} of ${position.count}, ${formatElapsed(position.remainingSeconds)} left`
                        : position.state === 'before'
                          ? `First block in ${formatElapsed(position.secondsToStart)}`
                          : 'The planned print time is over'}
                  </dd>
                </div>
                <div>
                  <dt>Screen</dt>
                  <dd>{wakeLock === null ? 'Asking to keep it on' : wakeLock ? 'Kept on by the meter' : 'Not kept on by this browser: keep it on yourself'}</dd>
                </div>
                <div>
                  <dt>Stops by itself</dt>
                  <dd>in {formatElapsed(Math.max(0, (stopAt - now) / 1000))}, a while after the print should end</dd>
                </div>
              </dl>
              {missing > 0 ? (
                <Notice tone="warning" title={`The phone stopped listening for ${formatDuration(missing)}.`} live>
                  The screen locked, or this page went to the background. Keep the screen on and this page open. Short breaks are
                  fine; if more than a tenth of the print is missing, the meter will not show a figure.
                </Notice>
              ) : null}
              {live.warnings.map((message) => (
                <Notice key={message} tone="warning" live>
                  {message}
                </Notice>
              ))}
              <button type="button" className="button button--large hm-wide" onClick={() => void stop()}>
                Stop and show the result
              </button>
              <p className="small muted">Stop when the print has finished and the printer has gone quiet. Stopping early gives fewer blocks to compare.</p>
            </div>
          ) : null}
        </Step>

        <Step step="result" number={4} title="Result" state={state}>
          {state.phase === 'analysing' ? <p role="status">Working out the result.</p> : null}
          {state.phase === 'done' ? <ResultView outcome={state.outcome} fileLabels={['ab']} onAgain={startOver} /> : null}
        </Step>
      </ol>

      {state.phase === 'failed' ? (
        <Notice
          tone="error"
          title="The meter stopped."
          action={
            <button type="button" className="button button--small" onClick={startOver}>
              Start over
            </button>
          }
        >
          {state.message}
        </Notice>
      ) : null}
    </>
  );
}

function CheckResult({ state, onStart, onAgain }: { state: Extract<PlanFlow, { phase: 'checked' }>; onStart: () => void; onAgain: () => void }) {
  const advice = checkAdvice(state.check);
  return (
    <>
      {advice.ready ? (
        <Notice tone="good" title="The microphone works." live>
          Level {level(state.check.levelDb)} dBFS(A), no overload.
        </Notice>
      ) : (
        <Notice tone="error" title="The meter cannot measure like this yet.">
          <ul>
            {advice.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </Notice>
      )}
      {advice.notes.length > 0 ? (
        <Notice tone="warning" title="Worth knowing">
          <ul>
            {advice.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </Notice>
      ) : null}
      {advice.ready ? (
        <>
          <p>
            Start the meter <strong>before</strong> you start the print, and leave it running until the printer has gone quiet at the
            end. You will tap once more, when the first layer starts.
          </p>
          <button type="button" className="button button--primary button--large hm-wide" onClick={onStart}>
            Start the meter
          </button>
        </>
      ) : (
        <div className="hm-actions">
          <button type="button" className="button button--primary button--large" onClick={onAgain}>
            Check again
          </button>
          {state.check.silent ? null : (
            <button type="button" className="button button--quiet button--large" onClick={onStart}>
              Record anyway
            </button>
          )}
        </div>
      )}
    </>
  );
}

/**
 * The taps that time the plan. The first is the one that counts: heating takes minutes more or
 * less than predicted, and from the first layer on the predicted times hold.
 */
function MarkPanel({ plan, planNow, marks, onMark, onUndo }: { plan: PlanTimeline; planNow: number | null; marks: readonly Mark[]; onMark: (planSeconds: number) => void; onUndo: () => void }) {
  const points = markPoints(plan);
  const [late, setLate] = useState(points[0]?.planSeconds ?? 0);
  if (plan.firstLayerSeconds === undefined) return null;
  const firstLayer = plan.firstLayerSeconds;

  if (planNow === null) {
    return (
      <div className="hm-callout">
        <p>
          <strong>Now start the print on the printer.</strong> It heats up first, for about {formatDuration(firstLayer)}, and draws one
          straight line along the front of the plate. That line is not the first layer yet: tap when the nozzle moves on and starts
          the print itself. A few seconds early or late is fine.
        </p>
        <button type="button" className="button button--primary button--large hm-wide" onClick={() => onMark(firstLayer)}>
          The first layer is starting
        </button>
        {points.length > 0 ? (
          <details className="disclosure">
            <summary>Missed it?</summary>
            <p>Pick a layer that is still to come. Tap when the printer's screen, or Fluidd, changes to that number.</p>
            <div className="hm-actions">
              <label className="hm-late">
                Layer{' '}
                <select value={late} onChange={(event) => setLate(Number(event.currentTarget.value))}>
                  {points.map((p) => (
                    <option key={p.layer} value={p.planSeconds}>
                      {p.layer}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" className="button button--large" onClick={() => onMark(late)}>
                It is starting now
              </button>
            </div>
          </details>
        ) : null}
      </div>
    );
  }

  const next = marks.length < 2 ? nextMarkPoint(plan, planNow) : null;
  return (
    <div className="hm-callout hm-callout--set">
      <p role="status">
        <CheckIcon size={16} /> {marks.length < 2 ? 'Timed. The meter knows which blocks are quiet.' : 'Timed twice. Nothing more to do until the print ends.'}{' '}
        <button type="button" className="button button--quiet button--small" onClick={onUndo}>
          Undo the last tap
        </button>
      </p>
      {next ? (
        <>
          <p>
            <strong>Optional: tap once more later.</strong> When the printer's screen changes to layer {next.layer}
            {next.planSeconds > planNow ? `, in about ${formatDuration(next.planSeconds - planNow)}` : ''}. It corrects the timing if the
            print runs slower than predicted, which matters most with tool changes.
          </p>
          <button type="button" className="button button--large hm-wide" onClick={() => onMark(next.planSeconds)}>
            Layer {next.layer} is starting
          </button>
        </>
      ) : null}
    </div>
  );
}
