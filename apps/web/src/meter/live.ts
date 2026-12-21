import { useEffect, useState } from 'react';
import type { MeterSession, RecordingGap } from '@u1-hush/acoustics';

export interface LiveState {
  /** Level of the last fast frame, dBFS(A); null before the first. */
  db: number | null;
  /** Seconds of trace, gaps included. */
  elapsedSeconds: number;
  /** Seconds of trace at the last clipped second, or null. */
  lastClipSeconds: number | null;
  /** Messages the session raised while running: paused by the system, microphone gone. */
  warnings: string[];
  gaps: RecordingGap[];
}

const EMPTY: LiveState = { db: null, elapsedSeconds: 0, lastClipSeconds: null, warnings: [], gaps: [] };

/** What a running session reports, as React state. */
export function useLive(session: MeterSession | null): LiveState {
  const [live, setLive] = useState<LiveState>(EMPTY);
  useEffect(() => {
    setLive(EMPTY);
    if (!session) return;
    const off = [
      session.on('level', (frame) => setLive((s) => ({ ...s, db: frame.db === frame.db ? frame.db : s.db, elapsedSeconds: frame.timeSeconds + 0.125 }))),
      session.on('clipping', (c) => setLive((s) => ({ ...s, lastClipSeconds: c.timeSeconds }))),
      session.on('warning', (w) => setLive((s) => (s.warnings.includes(w.message) ? s : { ...s, warnings: [...s.warnings, w.message] }))),
      session.on('gap', (gap) => setLive((s) => ({ ...s, gaps: [...s.gaps, gap] }))),
    ];
    return () => {
      for (const unsubscribe of off) unsubscribe();
    };
  }, [session]);
  return live;
}
