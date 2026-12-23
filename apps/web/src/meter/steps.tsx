import { useState, type ReactNode } from 'react';
import { STEP_DB } from '@u1-hush/acoustics';
import { Notice } from '../components/Notice';
import { CheckIcon, MicIcon } from '../components/icons';
import { formatClock, formatDuration, runtimeUtcOffset } from '../lib/format';
import { LevelMeter } from './components';
import { stepStatus, type FlowStep, type PlanFlow, type StepStatus } from './flow';
import type { LiveState } from './live';
import type { MicInput } from './audio';
import type { MoveSeen } from './motion';
import { SpeakerTest } from './SpeakerTest';
import { answers, keptStepTest } from './steptest';
import type { MeterRun } from './useMeterRun';
import { checkAdvice, level } from './words';

/** A clipped second stays on screen this long, so a short overload is not missed. */
const CLIP_SHOWN_SECONDS = 10;

export const clippingNow = (live: LiveState): boolean => live.lastClipSeconds !== null && live.elapsedSeconds - live.lastClipSeconds < CLIP_SHOWN_SECONDS;

export function Step({ step, number, title, state, done, children }: { step: FlowStep; number: number; title: string; state: PlanFlow; done?: ReactNode; children: ReactNode }) {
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

/** Where the phone goes. `still` says for how long it must not be moved. */
export function PlaceList({ still }: { still: string }) {
  return (
    <ul className="hm-place">
      <li>
        <strong>About 1 m from the printer,</strong> on a shelf or a chair. Not on the printer, and not on the table it stands on.
      </li>
      <li>
        <strong>{still}</strong> Do not pick it up; moving it changes the reading more than the printer does.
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
  );
}

/** The first two steps of every measurement: where the phone goes, and whether its microphone will do. */
export function PlaceAndCheck({ run, place, next, onStart }: { run: MeterRun; place: ReactNode; next: ReactNode; onStart: () => void }) {
  const { state, check } = run;
  return (
    <>
      <Step step="place" number={1} title="Put the phone in place" state={state} done="The phone is in place. Leave it there.">
        {place}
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
            <LevelMeter db={run.checkDb} clipping={false} />
          </>
        ) : null}
        {state.phase === 'checked' ? <CheckResult mic={run.mic} state={state} next={next} onStart={onStart} onAgain={() => void check()} askForMotion={run.askForMotion} /> : null}
      </Step>
    </>
  );
}

function CheckResult({ mic, state, next, onStart, onAgain, askForMotion }: { mic: MicInput; state: Extract<PlanFlow, { phase: 'checked' }>; next: ReactNode; onStart: () => void; onAgain: () => void; askForMotion: (() => void) | null }) {
  const [test, setTest] = useState(keptStepTest);
  /** While the phone plays, nothing else may be started on its microphone. */
  const [playing, setPlaying] = useState(false);
  const advice = checkAdvice(state.check, state.shake, answers(test) ? test : keptStepTest());
  // Where the browser confirms that all processing is off, the test is there to be found on the meter's first page, and not in the way here.
  const offerTest = state.check.usable && state.check.agcActive !== true && (state.check.agcActive === 'unknown' || (test !== undefined && !answers(test)) || !advice.ready);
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
      {askForMotion && advice.ready ? (
        <div className="hm-callout">
          <p>
            <strong>Optional.</strong> This phone can notice when it is moved, which changes the level more than a printer does. The browser asks first.
          </p>
          <button type="button" className="button button--large" onClick={askForMotion}>
            Allow the motion sensor
          </button>
        </div>
      ) : null}
      {offerTest ? (
        <div className={answers(test) ? undefined : 'hm-callout'}>
          {answers(test) ? null : (
            <p>
              <strong>Find out whether this phone hears right.</strong> It plays a noise that steps by {STEP_DB} dB and checks that it hears {STEP_DB} dB. Once is enough for this phone.
            </p>
          )}
          <SpeakerTest mic={mic} test={test} onTest={setTest} keepOpen said={!advice.ready} onBusy={setPlaying} />
        </div>
      ) : null}
      {playing ? null : advice.ready ? (
        <>
          {next}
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

/** Less than this in all is a busy phone, not a locked one, and the owner can do nothing about it. */
const NOTICED_SECONDS = 3;

/** What went wrong while listening: time lost, and whatever the session has to say. */
export function LiveNotices({ live, gapAdvice }: { live: LiveState; gapAdvice: string }) {
  const missing = live.gaps.reduce((sum, g) => sum + g.seconds, 0);
  return (
    <>
      {missing > NOTICED_SECONDS ? (
        <Notice tone="warning" title={`The phone stopped listening for ${formatDuration(missing)}.`} live>
          {gapAdvice}
        </Notice>
      ) : null}
      {live.warnings.map((message) => (
        <Notice key={message} tone="warning" live>
          {message}
        </Notice>
      ))}
    </>
  );
}

/** `cost` says what the move does to this measurement. */
export function MovedNotice({ moves, cost }: { moves: readonly MoveSeen[] | null; cost: string }) {
  const last = moves?.[moves.length - 1];
  if (!last) return null;
  return (
    <Notice tone="warning" title={`The phone was moved at ${formatClock(last.at, runtimeUtcOffset(last.at))}.`} live>
      {cost}
    </Notice>
  );
}

export function Stopped({ run }: { run: MeterRun }) {
  if (run.state.phase !== 'failed') return null;
  return (
    <Notice
      tone="error"
      title="The meter stopped."
      action={
        <button type="button" className="button button--small" onClick={run.startOver}>
          Start over
        </button>
      }
    >
      {run.state.message}
    </Notice>
  );
}
