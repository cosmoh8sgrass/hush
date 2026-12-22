import { useEffect, useState } from 'react';
import { KnockCounter, type MeterSession, type RecordingGap } from '@u1-hush/acoustics';

export interface LiveState {
  /** Level of the last fast frame, dBFS(A); null before the first. */
  db: number | null;
  /** Seconds of trace, gaps included. */
  elapsedSeconds: number;
  /** Knocks in the last minute; null before the first level. */
  knocks: number | null;
  /** Seconds of trace at the last clipped second, or null. */
  lastClipSeconds: number | null;
  /** Messages the session raised while running: paused by the system, microphone gone. */
  warnings: string[];
  gaps: RecordingGap[];
}

const EMPTY: LiveState = { db: null, knocks: null, elapsedSeconds: 0, lastClipSeconds: null, warnings: [], gaps: [] };

/** The session reports a level this often. */
const FRAME_SECONDS = 0.125;

/** What a running session reports, as React state. */
export function useLive(session: MeterSession | null): LiveState {
  const [live, setLive] = useState<LiveState>(EMPTY);
  useEffect(() => {
    setLive(EMPTY);
    if (!session) return;
    const counter = new KnockCounter(FRAME_SECONDS);
    let frames = 0;
    const off = [
      session.on('level', (frame) => {
        counter.push(frame.db);
        // Once a second is often enough for a number that looks back a minute.
        const knocks = frames++ % 8 === 0 ? counter.count() : null;
        setLive((s) => ({ ...s, db: frame.db === frame.db ? frame.db : s.db, knocks: knocks ?? s.knocks, elapsedSeconds: frame.timeSeconds + FRAME_SECONDS }));
      }),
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
