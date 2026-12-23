import { useEffect, useMemo, useRef, useState } from 'react';
import { aboveRoom, type PlanTimeline } from '@u1-hush/acoustics';
import { CheckIcon } from '../components/icons';
import { Notice } from '../components/Notice';
import { formatDuration, formatElapsed } from '../lib/format';
import type { MicInput } from './audio';
import { autoStopAt, markPoints, nextMarkPoint, planPosition, planSecondsAt } from './clock';
import { blockLabel, LevelMeter, PlanStrip, ResultView } from './components';
import type { Mark } from './flow';
import { abOutcome } from './outcome';
import { clippingNow, LiveNotices, MovedNotice, PlaceAndCheck, PlaceList, Step, Stopped } from './steps';
import { newDraft, withMarks, type Draft } from './store';
import { useDraft } from './useDraft';
import { useClock, useMeterRun } from './useMeterRun';

const NO_MARKS: readonly Mark[] = [];

/** By then the first layer's own noise has been heard long enough to be held against the room. */
const ROOM_AFTER_SECONDS = 45;
/** Under this a quiet mode that takes away 5 dB would already end in the noise of the room. */
const NEAR_ROOM_DB = 6;

export function PlanMeter({ plan, mic, onBusy }: { plan: PlanTimeline; mic: MicInput; onBusy: (busy: boolean) => void }) {
  const run = useMeterRun(mic, onBusy);
  const { state, dispatch, live, wakeLock, session } = run;
  const now = useClock(state.phase === 'recording', 500);
  const [draft, setDraft] = useState<Draft | null>(null);
  const marks = state.phase === 'recording' ? state.marks : NO_MARKS;
  const saved = useDraft(session, draft, marks, run.moves);

  const start = (): void => {
    setDraft(newDraft('ab', plan, Date.now()));
    void run.start(plan);
  };

  const stop = async (): Promise<void> => {
    const taps = state.phase === 'recording' ? state.marks : [];
    const recording = await run.finish();
    if (!recording) return;
    await run.show(() => abOutcome(withMarks(recording, taps), plan));
  };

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

  const first = marks[0]?.at ?? null;
  const settled = first !== null && now - first > 1000 * ROOM_AFTER_SECONDS;
  const above = useMemo(() => {
    if (!settled || !session) return null;
    const heard = session.snapshot();
    return aboveRoom(heard, (first - Date.parse(heard.startedAt)) / 1000);
  }, [settled, first, session]);

  const position = planNow === null ? null : planPosition(plan, planNow);

  return (
    <>
      <ol className="hm-steps" ref={steps}>
        <PlaceAndCheck
          run={run}
          place={
            <>
              <PlaceList still="In the same spot for the whole print." />
              <details className="disclosure">
                <summary>Is it about a neighbour, or somebody asleep next door?</summary>
                <p>
                  Put the phone in that room instead, where their head is, with the doors as they are at night. Start the meter a few minutes
                  before the print: the result then also says how far printing stands above that room's own noise.
                </p>
                <p>
                  Through a wall the phone may not find the print at all, and the meter then says it cannot tell. A person may still hear a hum
                  or a knock that a phone cannot.
                </p>
              </details>
            </>
          }
          next={
            <p>
              Start the meter <strong>before</strong> you start the print, and leave it running until the printer has gone quiet at the
              end. You will tap once more, when the first layer starts.
            </p>
          }
          onStart={start}
        />

        <Step step="record" number={3} title="Record the print" state={state}>
          {state.phase === 'starting' ? <p role="status">Starting the meter.</p> : null}
          {state.phase === 'recording' ? (
            <div className="hm-live">
              <MarkPanel plan={plan} planNow={planNow} marks={marks} onMark={mark} onUndo={() => dispatch({ type: 'undo-mark' })} />
              <LevelMeter db={live.db} clipping={clippingNow(live)} knocks={live.knocks} />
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
              <MovedNotice moves={run.moves} cost="The blocks it was moved in are left out, and none are compared across the move. Leave it where it is now." />
              {above !== null && above < NEAR_ROOM_DB ? (
                <Notice tone="warning" title={`The print is only ${Math.max(0, Math.round(above))} dB louder here than the room was before it.`} live>
                  Quiet mode cannot bring it below the room, so the difference will come out too small.{' '}
                  {run.moves === null
                    ? 'Do not move the phone now. Next time, put it closer or measure when the room is quieter.'
                    : 'Make the room quieter if you can. Or move the phone closer now, once: the meter notices and leaves out the blocks around it.'}
                </Notice>
              ) : null}
              <LiveNotices
                live={live}
                gapAdvice="The screen locked, or this page went to the background. Keep the screen on and this page open. Short breaks are fine; if more than a tenth of the print is missing, the meter will not show a figure."
              />
              <button type="button" className="button button--large hm-wide" onClick={() => void stop()}>
                Stop and show the result
              </button>
              <p className="small muted">Stop when the print has finished and the printer has gone quiet. Stopping early gives fewer blocks to compare.</p>
            </div>
          ) : null}
        </Step>

        <Step step="result" number={4} title="Result" state={state}>
          {state.phase === 'analysing' ? <p role="status">Working out the result.</p> : null}
          {state.phase === 'done' && state.outcome ? <ResultView outcome={state.outcome} keep={draft && { id: draft.id, kind: 'ab' }} onKept={saved.forget} fileLabels={['ab']} onAgain={run.startOver} /> : null}
        </Step>
      </ol>

      <Stopped run={run} />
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
