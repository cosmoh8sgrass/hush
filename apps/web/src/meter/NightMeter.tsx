import { useEffect, useMemo, useRef, useState } from 'react';
import { exportRecording, importRecording, joinRecordings, type PlanTimeline, type Recording } from '@u1-hush/acoustics';
import { Notice } from '../components/Notice';
import { formatDuration, formatElapsed } from '../lib/format';
import type { MicInput } from './audio';
import { useBattery } from './battery';
import { Bedside } from './Bedside';
import { LevelMeter } from './components';
import type { Mark } from './flow';
import { NightView } from './NightView';
import { clockAt } from './nightwords';
import { clippingNow, LiveNotices, PlaceAndCheck, Step, Stopped } from './steps';
import { newDraft, saveMeasurement, withPlan, type Draft } from './store';
import { useDraft } from './useDraft';
import { useClock, useMeterRun } from './useMeterRun';

/** Longer than any night, and short enough that a phone forgotten on a shelf does not fill its memory. */
const LONGEST_SECONDS = 14 * 3600;

/** An unfinished log that the owner wants to go on with. */
export interface Unfinished {
  draft: Draft;
  recording: Recording;
}

const NO_MARKS: readonly Mark[] = [];

export function NightMeter({ plan, resume, mic, onBusy }: { plan: PlanTimeline | null; resume: Unfinished | null; mic: MicInput; onBusy: (busy: boolean) => void }) {
  const run = useMeterRun(mic, onBusy);
  const { state, live, wakeLock, session } = run;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dark, setDark] = useState(false);
  const [night, setNight] = useState<{ id: string; recording: Recording } | null>(null);
  const [kept, setKept] = useState(true);
  const battery = useBattery();
  const recording = state.phase === 'recording';
  const marks = recording ? state.marks : NO_MARKS;
  // A print that was marked before the page was dropped stays marked.
  const allMarks = useMemo(() => (resume ? [...resume.draft.marks, ...marks] : marks), [resume, marks]);
  const saved = useDraft(session, draft, allMarks);
  const now = useClock(recording, 1000);

  const start = (): void => {
    setDraft(resume?.draft ?? newDraft('night', plan, Date.now()));
    void run.start(plan);
  };

  const keep = (next: { id: string; recording: Recording }): void => {
    setNight(next);
    saveMeasurement({ id: next.id, kind: 'night', startedAt: Date.parse(next.recording.startedAt), files: [exportRecording(next.recording)] }).then(
      () => {
        setKept(true);
        // Only now: until the whole night is on the disk, its pieces are all there is.
        saved.forget();
      },
      () => setKept(false),
    );
  };

  const stop = async (): Promise<void> => {
    const taps = [...allMarks];
    const part = await run.finish();
    if (!part || !draft) return;
    setDark(false);
    const whole = resume ? joinRecordings([resume.recording, part]) : part;
    // As its file holds it, so that the page shows the same night when it is opened again.
    const result = importRecording(exportRecording(withPlan({ ...whole, sync: undefined }, draft.plan, taps)));
    keep({ id: draft.id, recording: result });
    run.dispatch({ type: 'analysed', outcome: null });
  };

  useEffect(() => {
    if (recording && live.elapsedSeconds > LONGEST_SECONDS) void stop();
  });

  const result = useRef<HTMLOListElement | null>(null);
  const done = state.phase === 'done';
  useEffect(() => {
    if (done) result.current?.querySelector('.hm-step--active')?.scrollIntoView({ block: 'start' });
  }, [done]);

  const again = (): void => {
    setNight(null);
    setDraft(null);
    run.startOver();
  };

  return (
    <>
      {dark && recording ? <Bedside onLeave={() => setDark(false)} /> : null}
      <ol className="hm-steps" ref={result}>
        <PlaceAndCheck
          run={run}
          place={
            <ul className="hm-place">
              <li>
                <strong>By your bed,</strong> where your head will be. On something soft, not on a table that shakes.
              </li>
              <li>
                <strong>On its charger.</strong> The screen has to stay on all night, or the phone stops listening. Turn the brightness all the way
                down; the page can go black.
              </li>
              <li>
                <strong>Do not disturb on,</strong> so that no message lights it up or rings.
              </li>
              <li>
                <strong>Microphone free,</strong> not under a pillow.
              </li>
            </ul>
          }
          next={
            <p>
              Leave this page open and in front. What was heard is saved on this phone every minute, so a dropped page or an empty battery
              costs a minute, not the night.
            </p>
          }
          onStart={start}
        />
        <Step step="record" number={3} title="Good night" state={state}>
          {state.phase === 'starting' ? <p role="status">Starting the meter.</p> : null}
          {recording ? (
            <div className="hm-live">
              {battery && !battery.charging ? (
                <Notice tone="warning" title="The phone is not charging.">
                  It is at {Math.round(battery.level * 100)} %. Plug it in: a night with the screen on can empty it.
                </Notice>
              ) : null}
              {wakeLock === false ? (
                <Notice tone="warning" title="This browser does not keep the screen on.">
                  Set the screen to never turn off in the phone's settings for tonight. When it goes off, the phone stops listening.
                </Notice>
              ) : null}
              {saved.refused ? (
                <Notice tone="warning" title="This browser does not let the page save the log.">
                  A private window often does not. The log goes on, but it is lost if the page closes.
                </Notice>
              ) : null}
              <button type="button" className="button button--primary button--large hm-wide" onClick={() => setDark(true)}>
                Make the screen black
              </button>
              {plan && allMarks.length === 0 ? (
                <div className="hm-callout">
                  <p>
                    <strong>Still awake when the print starts?</strong> Tap when the nozzle begins the first layer. If not, you can say the time in the
                    morning.
                  </p>
                  <button
                    type="button"
                    className="button button--large hm-wide"
                    onClick={() => run.dispatch({ type: 'mark', mark: { planSeconds: plan.firstLayerSeconds ?? 0, at: Date.now() } })}
                  >
                    The first layer is starting
                  </button>
                </div>
              ) : null}
              <LevelMeter db={live.db} clipping={clippingNow(live)} knocks={live.knocks} />
              <dl className="hm-facts hm-facts--live">
                <div>
                  <dt>Listening for</dt>
                  <dd className="mono">{formatElapsed(live.elapsedSeconds)}</dd>
                </div>
                <div>
                  <dt>Saved on this phone</dt>
                  <dd>{saved.savedAt === null ? 'After the first minute' : `${formatDuration((now - saved.savedAt) / 1000)} ago`}</dd>
                </div>
              </dl>
              <LiveNotices live={live} gapAdvice="The screen locked, or this page went to the background. The log has a hole there. Keep the screen on and this page in front." />
              <button type="button" className="button button--large hm-wide" onClick={() => void stop()}>
                Stop and show the night
              </button>
            </div>
          ) : null}
        </Step>
        <Step step="result" number={4} title="Your night" state={state}>
          {state.phase === 'analysing' ? <p role="status">Working out the night.</p> : null}
          {done && night ? (
            <>
              {kept ? null : (
                <Notice tone="warning" title="This browser did not keep the log.">
                  Download the data before you close the page.
                </Notice>
              )}
              <NightView key={night.id} recording={night.recording} onChange={(recording) => keep({ id: night.id, recording })} onAgain={again} />
            </>
          ) : null}
        </Step>
      </ol>
      <Stopped run={run} />
      {resume && !done ? (
        <p className="small muted">
          Going on with the log that began at {clockAt(resume.recording, 0)}. The time in between will show as a hole.
        </p>
      ) : null}
    </>
  );
}
