import { useCallback, useEffect, useRef, useState } from 'react';
import { endTrial, endTrialOnLeave, holdMinutes, printerNow, trialHolds, trialSwitch } from '@u1-hush/printer';
import { QUICK_SETTLE_SECONDS } from '@u1-hush/acoustics';
import type { QuietLevelId } from '../engine/types';
import { LOCAL_MODE } from '../printer/local';
import { usePrinter } from '../printer/usePrinter';

/** What the printer takes to change over: the macros look every 2 s. */
export const SWITCHING_SECONDS = 3;

/** How often a look at the printer makes sure that nobody else switched it while the meter listens. */
const WATCH_MS = 4000;

/** The owner's printer when this page may switch it: `hush ui` serves the page and Hush's macros are on it. */
export function useOwnPrinter(): string | null {
  const { connection, arrive } = usePrinter();
  const [own, setOwn] = useState<string | null>(null);
  const base = LOCAL_MODE && connection.status === 'ok' ? connection.base : null;
  useEffect(() => void (LOCAL_MODE && arrive()), [arrive]);
  useEffect(() => {
    setOwn(null);
    if (base === null) return;
    let live = true;
    printerNow(base).then(({ quiet }) => live && quiet.installed && setOwn(base), () => undefined);
    return () => {
      live = false;
    };
  }, [base]);
  return own;
}

export interface AutoSwitch {
  /** Why the printer could not be switched, or null. The test waits until `again` is called. */
  problem: string | null;
  again: () => void;
  /** Whether the printer is back as it was. `failed` leaves that to the printer's own timer. */
  back: 'no' | 'yes' | 'failed';
}

interface Wanted {
  /** The printer to switch, or null while no test runs or the owner switches by hand. */
  base: string | null;
  /** Null for normal. */
  level: QuietLevelId | null;
  /** The test waits for the switch now. */
  waiting: boolean;
  listenSeconds: number;
  onSwitched: () => void;
  /** Somebody else switched the printer, or the print ended, while the meter listened. */
  onSpoiled: () => void;
}

/**
 * Switches the printer whenever the quick test waits for it, and gives it back as it was when the
 * test ends in any way. The quiet stretches also end by the printer's own timer, for when this page
 * or the network is gone.
 */
export function useAutoSwitch({ base, level, waiting, listenSeconds, ...calls }: Wanted): AutoSwitch {
  const [problem, setProblem] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [back, setBack] = useState<AutoSwitch['back']>('no');
  const on = useRef(calls);
  on.current = calls;
  /** The switch on its way. Giving back must come after it, or the printer would stay quiet. */
  const sent = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    if (base === null) return;
    setBack('no');
    setProblem(null);
    const leave = (): void => endTrialOnLeave(base);
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      void sent.current
        .then(() => endTrial(base))
        .then(() => setBack('yes'), () => setBack('failed'));
    };
  }, [base]);

  useEffect(() => {
    if (base === null || !waiting) return;
    const stop = new AbortController();
    setProblem(null);
    const turn = sent.current.then(() => (stop.signal.aborted ? undefined : trialSwitch(base, level, holdMinutes(QUICK_SETTLE_SECONDS + listenSeconds), stop.signal)));
    sent.current = turn.then(() => undefined, () => undefined);
    turn.then(
      () => !stop.signal.aborted && on.current.onSwitched(),
      (error: unknown) => !stop.signal.aborted && setProblem(error instanceof Error ? error.message : String(error)),
    );
    return () => stop.abort();
  }, [base, level, waiting, listenSeconds, round]);

  useEffect(() => {
    if (base === null || waiting) return;
    // A look that gets no answer says nothing about the printer: the next one or the next switch will.
    const timer = setInterval(() => void trialHolds(base, level).then((holds) => holds || on.current.onSpoiled(), () => undefined), WATCH_MS);
    return () => clearInterval(timer);
  }, [base, level, waiting]);

  return { problem, again: useCallback(() => setRound((n) => n + 1), []), back };
}
