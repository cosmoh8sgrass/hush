import { useEffect, useReducer, useRef, useState } from 'react';
import { leq, planOfStretches, QUICK_SETTLE_SECONDS, QUICK_STRETCHES, type Stretch } from '@u1-hush/acoustics';
import type { QuietLevelId } from '../engine/types';
import { CodeBlock } from '../components/CodeBlock';
import { Notice } from '../components/Notice';
import { formatElapsed } from '../lib/format';
import { levelName, QUIET_LEVELS } from '../lib/levels';
import type { MicInput } from './audio';
import { Choice } from './Choice';
import { LevelMeter, ResultView } from './components';
import { abOutcome } from './outcome';
import { inRecording, isComplete, nextIsQuiet, QUICK_START, quickPhase, quickReducer, quietName, switchCommands, topSpeed, type SwitchWay } from './quick';
import { clippingNow, LiveNotices, PlaceAndCheck, PlaceList, Step, Stopped } from './steps';
import { newId } from './store';
import { useClock, useMeterRun } from './useMeterRun';
import { level as levelText } from './words';

const WAYS: readonly { value: SwitchWay; label: string }[] = [
  { value: 'macros', label: 'Hush is on it' },
  { value: 'stock', label: 'Nothing installed' },
];
const LENGTHS = [30, 60];
/** What an owner needs to find the console, paste a line and tap, on top of the listening. */
const SWITCH_SECONDS = 12;

/** A stretch that lost more than this at once is done again. */
const SPOILS_SECONDS = 2;

const minutes = (listenSeconds: number): number => Math.round((QUICK_STRETCHES * (listenSeconds + QUICK_SETTLE_SECONDS + SWITCH_SECONDS)) / 60);

export function QuickMeter({ mic, onBusy }: { mic: MicInput; onBusy: (busy: boolean) => void }) {
  const run = useMeterRun(mic, onBusy);
  const { state, live, wakeLock, session } = run;
  const [way, setWay] = useState<SwitchWay>('macros');
  const [quietLevel, setQuietLevel] = useState<QuietLevelId>('night');
  const [listenSeconds, setListenSeconds] = useState(30);
  const [quick, dispatch] = useReducer(quickReducer, QUICK_START);
  /** Mean level of each finished stretch, dBFS(A), in the order of `quick.done`. */
  const [levels, setLevels] = useState<number[]>([]);
  /** Why stretches have to be done again, if they do. */
  const [restarted, setRestarted] = useState<'gap' | 'moved' | null>(null);
  const [id, setId] = useState('');
  const commands = switchCommands(way, quietLevel);
  const recording = state.phase === 'recording';
  const now = useClock(recording && quick.switchedAt !== null, 250);
  const phase = quickPhase(quick, now, listenSeconds);

  useEffect(() => {
    dispatch({ type: 'tick', at: now, listenSeconds });
  }, [now, listenSeconds]);

  const gaps = live.gaps.length;
  const seenGaps = useRef(0);
  const listening = quick.switchedAt !== null;
  const lost = live.gaps[gaps - 1]?.seconds ?? 0;
  useEffect(() => {
    // A fraction of a second lost on a busy phone leaves the level right; a real hole does not.
    if (gaps > seenGaps.current && listening && lost > SPOILS_SECONDS) {
      dispatch({ type: 'again' });
      setRestarted('gap');
    }
    seenGaps.current = gaps;
  }, [gaps, listening, lost]);

  const moved = run.moves?.length ?? 0;
  const seenMoves = useRef(0);
  const begun = listening || quick.done.length > 0;
  useEffect(() => {
    if (moved > seenMoves.current && begun) {
      dispatch({ type: 'moved' });
      setRestarted('moved');
    }
    seenMoves.current = moved;
  }, [moved, begun]);

  useEffect(() => {
    if (!session || quick.done.length === 0) return setLevels([]);
    const { startedAt, levels: trace, frameSeconds } = session.snapshot();
    setLevels(inRecording(quick.done, Date.parse(startedAt)).map((s) => leq(trace.subarray(Math.round(s.start / frameSeconds), Math.round(s.end / frameSeconds)))));
  }, [quick.done, session]);

  const stop = async (done: readonly Stretch[]): Promise<void> => {
    const result = await run.finish();
    if (!result) return;
    setId(newId('quick', Date.now()));
    const { plan, sync } = planOfStretches(inRecording(done, Date.parse(result.startedAt)), quietName(way, quietLevel));
    await run.show(() => abOutcome({ ...result, plan, sync }, plan));
  };

  useEffect(() => {
    if (recording && isComplete(quick)) void stop(quick.done);
  });

  const start = (): void => {
    seenGaps.current = 0;
    seenMoves.current = 0;
    setRestarted(null);
    dispatch({ type: 'reset' });
    void run.start(null);
  };

  const toQuiet = nextIsQuiet(quick);
  const number = Math.min(QUICK_STRETCHES, quick.done.length + 1);
  const side = toQuiet ? 'quiet' : 'normal';

  return (
    <>
      <ol className="hm-steps">
        <PlaceAndCheck
          run={run}
          place={
            <>
              <Choice question="How do you switch the printer?" options={WAYS} value={way} onChange={setWay} />
              <Choice question="Quiet level to test" options={QUIET_LEVELS.map((id) => ({ value: id, label: levelName(id) }))} value={quietLevel} onChange={setQuietLevel} />
              <Choice question="Listen each time for" options={LENGTHS.map((seconds) => ({ value: seconds, label: `${seconds} s` }))} value={listenSeconds} onChange={setListenSeconds} />
              <p>
                {QUICK_STRETCHES} times, so about <strong>{minutes(listenSeconds)} minutes</strong> in all. 60 s gives a narrower interval.
                {way === 'stock'
                  ? ` With nothing installed this tests only the top speed, ${topSpeed(quietLevel)} mm/s. Acceleration, which Hush also lowers, cannot be held by hand: the file sets it again and again.`
                  : ''}
              </p>
              <p>
                <strong>You need</strong> a normal print that is running and past its first layers, not one that Hush already made quiet,
                and the printer's console in Fluidd, open on this phone or, better, on a computer.
              </p>
              <PlaceList still="In the same spot for the whole test." />
            </>
          }
          next={
            <p>
              Start when the print is past its first layers and <strong>nothing will interrupt you for {minutes(listenSeconds)} minutes</strong>. You will send a line to the printer {QUICK_STRETCHES} times and tap here each time.
            </p>
          }
          onStart={start}
        />

        <Step step="record" number={3} title="Switch and listen" state={state}>
          {state.phase === 'starting' ? <p role="status">Starting the meter.</p> : null}
          {recording ? (
            <div className="hm-live">
              <div className="hm-callout">
                {phase.phase === 'switch' ? (
                  <>
                    <p role="status">
                      <strong>
                        {number} of {QUICK_STRETCHES}: {quick.done.length === 0 ? 'make sure the printer is in normal mode.' : `switch the printer to ${side}.`}
                      </strong>{' '}
                      Send this line in the console, then tap.
                    </p>
                    <CodeBlock lines={[toQuiet ? commands.quiet : commands.normal]} label={`Command for ${side} mode`} />
                    <button type="button" className="button button--primary button--large hm-wide" onClick={() => dispatch({ type: 'switched', at: Date.now() })}>
                      It is {side} now
                    </button>
                  </>
                ) : phase.phase === 'settle' ? (
                  <p role="status">
                    <strong>
                      {number} of {QUICK_STRETCHES}: waiting for the printer to change over.
                    </strong>{' '}
                    It finishes the moves it had already planned first.
                  </p>
                ) : (
                  <p role="status">
                    <strong>
                      {number} of {QUICK_STRETCHES}: listening to {side} printing.
                    </strong>{' '}
                    Keep still, do not talk.
                  </p>
                )}
                {phase.phase === 'settle' || phase.phase === 'listen' ? <p className="hm-countdown hm-num">{formatElapsed(Math.ceil(phase.left))}</p> : null}
              </div>
              {restarted ? (
                <Notice tone="warning" live>
                  {restarted === 'gap'
                    ? 'The phone stopped listening for a moment, so that stretch does not count. Do it once more.'
                    : 'The phone was moved. Stretches from two places cannot be compared, so the test goes on from the last pair before that. Leave the phone where it is now.'}
                </Notice>
              ) : null}
              <Stretches levels={levels} current={quick.switchedAt === null ? null : quick.done.length} />
              <LevelMeter db={live.db} clipping={clippingNow(live)} knocks={live.knocks} />
              {wakeLock === false ? <p className="small muted">This browser does not keep the screen on. Keep it on yourself.</p> : null}
              <LiveNotices live={live} gapAdvice="The screen locked, or this page went to the background. Keep the screen on and this page open." />
              <div className="hm-actions">
                {quick.done.length > 0 || quick.switchedAt !== null ? (
                  <button type="button" className="button button--large" onClick={() => dispatch({ type: 'again' })}>
                    {quick.switchedAt !== null ? 'Do this one again' : 'Do the last one again'}
                  </button>
                ) : null}
                <button type="button" className="button button--quiet button--large" onClick={run.startOver}>
                  Give up
                </button>
              </div>
              <p className="small muted">Do one again when something else made a noise in it. All {QUICK_STRETCHES} are needed: with fewer the meter cannot tell chance from the printer, so it shows no figure.</p>
            </div>
          ) : null}
        </Step>

        <Step step="result" number={4} title="Result" state={state}>
          {state.phase === 'analysing' ? <p role="status">Working out the result.</p> : null}
          {state.phase === 'done' && state.outcome ? (
            <>
              <Notice tone="warning" title="Your printer is still in quiet mode.">
                To put it back to normal, send this line:
                <CodeBlock lines={[commands.normal]} label="Command for normal mode" />
              </Notice>
              <ResultView outcome={state.outcome} keep={{ id, kind: 'quick' }} fileLabels={['quick']} onAgain={run.startOver} />
            </>
          ) : null}
        </Step>
      </ol>
      <Stopped run={run} />
    </>
  );
}

/** The eight stretches: which are done, and how loud each was. */
function Stretches({ levels, current }: { levels: readonly number[]; current: number | null }) {
  return (
    <ol className="hm-stretches" aria-label="Stretches">
      {Array.from({ length: QUICK_STRETCHES }, (_, i) => {
        const db = levels[i];
        const quiet = i % 2 === 1;
        return (
          <li key={i} className={`hm-stretch hm-stretch--${quiet ? 'quiet' : 'normal'}`} aria-current={current === i ? 'step' : undefined}>
            <span>{quiet ? 'Quiet' : 'Normal'}</span>
            <strong className="hm-num">{db === undefined || db !== db ? (current === i ? '…' : '\u2013') : levelText(db)}</strong>
          </li>
        );
      })}
    </ol>
  );
}
