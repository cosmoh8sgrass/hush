import { useEffect, useRef, useState } from 'react';
import { STEP_DB, STEP_TEST_SECONDS, type StepTest } from '@u1-hush/acoustics';
import { Notice } from '../components/Notice';
import { formatElapsed } from '../lib/format';
import { describeMicrophoneError, type MicInput } from './audio';
import { answers, keepStepTest, keptStepTest, stepTestWords } from './steptest';

interface SpeakerTestProps {
  mic: MicInput;
  /** The last answer, or undefined before the first. */
  test: StepTest | undefined;
  onTest: (test: StepTest) => void;
  /** The microphone belongs to a measurement that goes on after the test. */
  keepOpen?: boolean;
  /** The page around it already says what the phone answered. */
  said?: boolean;
  onBusy?: (busy: boolean) => void;
}

/** One button: the phone plays a step in loudness to itself and says how large it heard it. */
export function SpeakerTest({ mic, test, onTest, keepOpen = false, said = false, onBusy }: SpeakerTestProps) {
  const [asking, setAsking] = useState(false);
  const [until, setUntil] = useState<number | null>(null);
  const [left, setLeft] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      // Leaving the page part-way must not leave a microphone open behind it.
      if (!keepOpen) mic.close();
    };
  }, [mic, keepOpen]);

  useEffect(() => {
    if (!asking) return;
    onBusy?.(true);
    return () => onBusy?.(false);
  }, [asking, onBusy]);
  useEffect(() => {
    if (until === null) return;
    const tick = (): void => setLeft(Math.max(0, Math.ceil((until - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [until]);

  const play = async (): Promise<void> => {
    setError(null);
    setAsking(true);
    try {
      mic.wake();
      await mic.open();
      const heard = await mic.playSteps(() => setUntil(Date.now() + 1000 * STEP_TEST_SECONDS));
      if (!here.current) return;
      keepStepTest(heard);
      onTest(heard);
    } catch (e) {
      if (here.current) setError(describeMicrophoneError(e));
    } finally {
      if (!keepOpen && here.current) mic.close();
      setAsking(false);
      setUntil(null);
    }
  };

  const words = test ? stepTestWords(test) : null;
  return (
    <div className="hm-speaker">
      {until !== null ? (
        <>
          <p role="status">Playing and listening. Do not touch the phone, and keep quiet.</p>
          <p className="hm-countdown hm-num">{formatElapsed(left)}</p>
        </>
      ) : (
        <>
          {words && !said ? (
            <Notice tone={words.tone} title={words.title} live>
              {words.text}
            </Notice>
          ) : null}
          {error ? <Notice tone="error">{error}</Notice> : null}
          {answers(test) ? null : (
            <p className="small muted">Volume at about half, no headphones, no Bluetooth speaker. It hisses for {STEP_TEST_SECONDS} seconds, so not next to somebody who sleeps.</p>
          )}
          <button type="button" className="button button--large" disabled={asking} onClick={() => void play()}>
            {test || error ? 'Play it again' : 'Play the test noise'}
          </button>
        </>
      )}
    </div>
  );
}

/** The test on its own, for a phone nobody has measured with yet. */
export function SpeakerTestPanel({ mic }: { mic: MicInput }) {
  const [test, setTest] = useState(keptStepTest);
  return (
    <section className="panel hm-panel" aria-label="Speaker test">
      <h2>Does this phone hear right?</h2>
      <p>
        Half a minute, no printer needed. The phone plays a noise that steps up and down by {STEP_DB} dB and checks that it hears {STEP_DB} dB.
        That finds hidden gain control, which would make every difference read too small.
      </p>
      <SpeakerTest mic={mic} test={test} onTest={setTest} />
    </section>
  );
}
