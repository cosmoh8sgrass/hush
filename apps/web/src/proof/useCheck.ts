import { useCallback, useEffect, useRef, useState } from 'react';
import type { QuietLevelId } from '../engine/types';
import type { CheckEvent, CheckRequest } from './worker';

type Of<T extends CheckEvent['type']> = Extract<CheckEvent, { type: T }>;

/** What a check has found so far. */
export interface Findings {
  level: QuietLevelId;
  opened?: Of<'opened'>;
  sliced?: Of<'sliced'>;
  quiet?: Of<'quiet'>;
  compared?: Of<'compared'>;
  undone?: Of<'undone'>;
  done?: Of<'done'>;
  failed?: Of<'failed'>;
}

/** Runs the check in a worker of its own. A new check ends the one that is running. */
export function useCheck() {
  const worker = useRef<Worker | null>(null);
  const [findings, setFindings] = useState<Findings | null>(null);
  useEffect(() => () => worker.current?.terminate(), []);

  const send = useCallback((request: CheckRequest) => worker.current?.postMessage(request), []);

  const check = useCallback(
    (file: File, level: QuietLevelId) => {
      worker.current?.terminate();
      const next = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      worker.current = next;
      next.onmessage = ({ data }: MessageEvent<CheckEvent>) => setFindings((now) => (now ? { ...now, [data.type]: data } : now));
      next.onerror = () => setFindings((now) => (now ? { ...now, failed: { type: 'failed', message: 'The check stopped. The browser may have run out of memory for a file of this size.' } } : now));
      setFindings({ level });
      send({ type: 'check', file, level });
    },
    [send],
  );

  /** Puts a sliced speed back on one line of the quiet file and checks that instead. */
  const breakOne = useCallback(() => {
    setFindings((now) => now && { level: now.level, opened: now.opened, sliced: now.sliced });
    send({ type: 'spoil' });
  }, [send]);

  return { findings, check, breakOne };
}
