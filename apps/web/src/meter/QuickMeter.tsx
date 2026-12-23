import { useEffect, useReducer, useRef, useState } from 'react';
import { leq, planOfStretches, QUICK_SETTLE_SECONDS, QUICK_STRETCHES, type Stretch } from '@u1-hush/acoustics';
import { trialProblem } from '@u1-hush/printer';
import type { QuietLevelId } from '../engine/types';
import { CodeBlock } from '../components/CodeBlock';
import { Notice } from '../components/Notice';
import { formatElapsed } from '../lib/format';
import { levelName, QUIET_LEVELS } from '../lib/levels';
import type { MicInput } from './audio';
import { SWITCHING_SECONDS, useAutoSwitch, useOwnPrinter } from './autoSwitch';
import { Choice } from './Choice';
import { LevelMeter, ResultView } from './components';
import { abOutcome } from './outcome';
import { inRecording, isComplete, nextIsQuiet, QUICK_START, quickPhase, quickReducer, quietName, switchCommands, topSpeed, type SwitchWay } from './quick';
import { clippingNow, LiveNotices, PlaceAndCheck, PlaceList, Step, Stopped } from './steps';
import { newId } from './store';
import { useClock, useMeterRun } from './useMeterRun';
import { level as levelText } from './words';

/** Hush switches a printer it knows by itself; otherwise the owner sends a line eight times. */
type Way = 'auto' | SwitchWay;
const WAYS: readonly { value: Way; label: string }[] = [
  { value: 'macros', label: 'Hush is on it' },
  { value: 'stock', label: 'Nothing installed' },
];
/** Where this page knows a printer with Hush on it. */
const OWN_WAYS: typeof WAYS = [
  { value: 'auto', label: 'Hush does it' },
  { value: 'macros', label: 'I send a line' },
];
const LENGTHS = [30, 60];
/** What an owner needs to find the console, paste a line and tap, on top of the listening. */
const SWITCH_SECONDS = 12;

/** A stretch that lost more than this at once is done again. */
const SPOILS_SECONDS = 2;

const seconds = (listenSeconds: number, auto: boolean): number => QUICK_STRETCHES * (listenSeconds + QUICK_SETTLE_SECONDS + (auto ? SWITCHING_SECONDS : SWITCH_SECONDS));

export function QuickMeter({ mic, onBusy }: { mic: MicInput; onBusy: (busy: boolean) => void }) {
  const run = useMeterRun(mic, onBusy);
  const { state, live, wakeLock, session } = run;
  const own = useOwnPrinter();
  /** Null until the owner chooses: Hush's own way where there is one. */
  const [chosen, setWay] = useState<Way | null>(null);
  const picked = chosen ?? (own === null ? 'macros' : 'auto');
  const auto = picked === 'auto';
  const way: SwitchWay = auto ? 'macros' : picked;
  /** Why the printer cannot be switched for a test now. */
  const [cannot, setCannot] = useState<string | null>(null);
  const [quietLevel, setQuietLevel] = useState<QuietLevelId>('night');
  const [listenSeconds, setListenSeconds] = useState(30);
  const [quick, dispatch] = useReducer(quickReducer, QUICK_START);
  /** Mean level of each finished stretch, dBFS(A), in the order of `quick.done`. */
  const [levels, setLevels] = useState<number[]>([]);
  /** Why stretches have to be done again, if they do. */
  const [restarted, setRestarted] = useState<'gap' | 'moved' | 'switched' | null>(null);
  const [id, setId] = useState('');
  const commands = switchCommands(way, quietLevel);
  const minutes = Math.round(seconds(listenSeconds, auto) / 60);
  const recording = state.phase === 'recording';
  const now = useClock(recording && quick.switchedAt !== null, 250);
  const phase = quickPhase(quick, now, listenSeconds);

  useEffect(() => {
    dispatch({ type: 'tick', at: now, listenSeconds });
  }, [now, listenSeconds]);

  const toQuiet = nextIsQuiet(quick);
  const hush = useAutoSwitch({
    base: auto && recording && !isComplete(quick) ? own : null,
    level: toQuiet ? quietLevel : null,
    waiting: quick.switchedAt === null,
    listenSeconds,
    onSwitched: () => dispatch({ type: 'switched', at: Date.now() }),
    onSpoiled: () => {
      dispatch({ type: 'again' });
      setRestarted('switched');
    },
  });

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

  const start = async (): Promise<void> => {
    setCannot(null);
    if (auto && own !== null) {
      const why = await trialProblem(own, seconds(listenSeconds, true)).catch((error: unknown) => (error instanceof Error ? error.message : String(error)));
      if (why !== null) return setCannot(why);
    }
    seenGaps.current = 0;
    seenMoves.current = 0;
    setRestarted(null);
    dispatch({ type: 'reset' });
    await run.start(null);
  };

  const number = Math.min(QUICK_STRETCHES, quick.done.length + 1);
  const side = toQuiet ? 'quiet' : 'normal';

  return (
    <>
      <ol className="hm-steps">
        <PlaceAndCheck
          run={run}
          place={
            <>
              <Choice question="How do you switch the printer?" options={own === null ? WAYS : OWN_WAYS} value={picked} onChange={setWay} />
              <Choice question="Quiet level to test" options={QUIET_LEVELS.map((id) => ({ value: id, label: levelName(id) }))} value={quietLevel} onChange={setQuietLevel} />
              <Choice question="Listen each time for" options={LENGTHS.map((seconds) => ({ value: seconds, label: `${seconds} s` }))} value={listenSeconds} onChange={setListenSeconds} />
              <p>
                {QUICK_STRETCHES} times, so about <strong>{minutes} minutes</strong> in all. 60 s gives a narrower interval.
                {way === 'stock'
                  ? ` With nothing installed this tests only the top speed, ${topSpeed(quietLevel)} mm/s. Acceleration, which Hush also lowers, cannot be held by hand: the file sets it again and again.`
                  : ''}
              </p>
              <p>
                <strong>You need</strong> a normal print that is running and past its first layers, not one that Hush already made quiet
                {auto ? `. This page switches the printer at ${own?.replace(/^https?:\/\//, '')} each time, and puts it back to normal at the end. This computer listens, so it has to stand beside the printer.` : ", and the printer's console in Fluidd, open on this phone or, better, on a computer."}
              </p>
              <PlaceList still="In the same spot for the whole test." />
            </>
          }
          next={
            <>
              {auto ? (
                <p>
                  Start when the print is past its first layers, then <strong>leave the room quiet for {minutes} minutes</strong>. Keep this page open; there is nothing to tap.
                </p>
              ) : (
                <p>
                  Start when the print is past its first layers and <strong>nothing will interrupt you for {minutes} minutes</strong>. You will send a line to the printer {QUICK_STRETCHES} times and tap here each time.
                </p>
              )}
              {cannot === null ? null : <Notice tone="error" title="Not now.">{cannot}</Notice>}
            </>
          }
          onStart={() => void start()}
        />

        <Step step="record" number={3} title="Switch and listen" state={state}>
          {state.phase === 'starting' ? <p role="status">Starting the meter.</p> : null}
          {recording ? (
            <div className="hm-live">
              <div className={hush.problem === null ? 'hm-callout' : undefined}>
                {phase.phase === 'switch' && auto ? (
                  hush.problem === null ? (
                    <p role="status">
                      <strong>
                        {number} of {QUICK_STRETCHES}: switching the printer to {side}.
                      </strong>{' '}
                      It answers within seconds, or when it is done with a tool change.
                    </p>
                  ) : (
                    <Notice
                      tone="error"
                      title="The test is waiting."
                      action={
                        <button type="button" className="button" onClick={hush.again}>
                          Try again
                        </button>
                      }
                    >
                      {hush.problem}
                    </Notice>
                  )
                ) : phase.phase === 'switch' ? (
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
                  {restarted === 'switched'
                    ? 'The printer was switched by somebody else, or stopped printing. That stretch does not count and is done once more.'
                    : restarted === 'gap'
                      ? `The ${auto ? 'computer' : 'phone'} stopped listening for a moment, so that stretch does not count. ${auto ? 'It is done' : 'Do it'} once more.`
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
              {auto && hush.back === 'yes' ? (
                <Notice tone="good" title="Your printer is back to normal." />
              ) : (
                <Notice tone="warning" title={auto ? 'This page could not reach the printer to put it back to normal.' : 'Your printer is still in quiet mode.'}>
                  {auto ? 'It does so by itself within minutes. To be sure, send this line:' : 'To put it back to normal, send this line:'}
                  <CodeBlock lines={[commands.normal]} label="Command for normal mode" />
                </Notice>
              )}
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
