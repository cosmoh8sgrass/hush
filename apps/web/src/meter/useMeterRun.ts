import { useCallback, useEffect, useReducer, useRef, useState, type Dispatch } from 'react';
import type { MeterSession, PlanTimeline, Recording } from '@u1-hush/acoustics';
import { describeMicrophoneError, type MicInput } from './audio';
import { FIRST_STEP, flowReducer, type FlowEvent, type PlanFlow } from './flow';
import { useLive, type LiveState } from './live';
import type { Outcome } from './outcome';

export interface MeterRun {
  state: PlanFlow;
  dispatch: Dispatch<FlowEvent>;
  /** Level during the microphone check, dBFS(A). */
  checkDb: number | null;
  session: MeterSession | null;
  live: LiveState;
  /** Whether the screen is kept on. Null until the browser has answered. */
  wakeLock: boolean | null;
  check: () => Promise<void>;
  start: (plan: PlanTimeline | null) => Promise<void>;
  /** Stops listening and hands over the recording; null when there was nothing to stop. */
  finish: () => Promise<Recording | null>;
  /** Works out the result after "Working out the result" is on the screen, and shows it. */
  show: (analyse: () => Outcome) => Promise<void>;
  startOver: () => void;
}

/** The microphone's way through a measurement: check, listen, stop. What is done with the sound is the caller's. */
export function useMeterRun(mic: MicInput, onBusy: (busy: boolean) => void): MeterRun {
  const [state, dispatch] = useReducer(flowReducer, FIRST_STEP);
  const [checkDb, setCheckDb] = useState<number | null>(null);
  const [session, setSession] = useState<MeterSession | null>(null);
  const [wakeLock, setWakeLock] = useState<boolean | null>(null);
  const live = useLive(session);
  const stopping = useRef(false);

  const recording = state.phase === 'recording';
  useEffect(() => {
    onBusy(recording);
    if (!recording) return;
    const ask = (event: BeforeUnloadEvent): void => event.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => {
      window.removeEventListener('beforeunload', ask);
      onBusy(false);
    };
  }, [recording, onBusy]);

  const running = useRef<MeterSession | null>(null);
  running.current = session;
  // Leaving the page part-way must not leave a microphone open behind it.
  useEffect(
    () => () => {
      if (running.current?.state === 'running') void running.current.stop().catch(() => undefined);
      mic.close();
    },
    [mic],
  );

  const failed = (error: unknown): void => dispatch({ type: 'failed', message: describeMicrophoneError(error) });

  const check = async (): Promise<void> => {
    try {
      mic.wake();
    } catch (error) {
      failed(error);
      return;
    }
    dispatch({ type: 'open' });
    setCheckDb(null);
    try {
      await mic.open();
      dispatch({ type: 'opened' });
      dispatch({ type: 'checked', check: await mic.check(setCheckDb) });
    } catch (error) {
      failed(error);
    }
  };

  const start = async (plan: PlanTimeline | null): Promise<void> => {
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
      failed(error);
    }
  };

  const finish = async (): Promise<Recording | null> => {
    if (!session || stopping.current || state.phase !== 'recording') return null;
    stopping.current = true;
    dispatch({ type: 'stop' });
    try {
      const result = await session.stop();
      mic.close();
      setSession(null);
      return result;
    } catch (error) {
      failed(error);
      return null;
    }
  };

  const show = useCallback(async (analyse: () => Outcome): Promise<void> => {
    // Lets "Working out the result" paint before the analysis holds the main thread.
    await new Promise((resolve) => setTimeout(resolve, 50));
    try {
      dispatch({ type: 'analysed', outcome: analyse() });
    } catch (error) {
      dispatch({ type: 'failed', message: describeMicrophoneError(error) });
    }
  }, []);

  const startOver = (): void => {
    if (session && session.state === 'running') void session.stop().catch(() => undefined);
    setSession(null);
    mic.close();
    stopping.current = false;
    dispatch({ type: 'reset' });
  };

  return { state, dispatch, checkDb, session, live, wakeLock, check, start, finish, show, startOver };
}

/** The time of day, moving while something waits for it. */
export function useClock(running: boolean, everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [running, everyMs]);
  return now;
}
