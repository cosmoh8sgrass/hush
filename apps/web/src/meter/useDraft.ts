import { useCallback, useEffect, useRef, useState } from 'react';
import { sliceRecording, type MeterSession } from '@u1-hush/acoustics';
import type { Mark } from './flow';
import { withMoves, type MoveSeen } from './motion';
import { deleteDraft, saveDraft, saveDraftPart, type Draft } from './store';

const SAVE_EVERY_MS = 60_000;

export interface DraftState {
  /** When the last piece was saved, epoch milliseconds; null before the first. */
  savedAt: number | null;
  /** The browser would not keep it. The recording goes on, but only as long as the page is open. */
  refused: boolean;
  forget: () => void;
}

/** Saves a running recording piece by piece, every minute and whenever the page goes out of sight. */
export function useDraft(session: MeterSession | null, draft: Draft | null, marks: readonly Mark[], moves: readonly MoveSeen[] | null): DraftState {
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [refused, setRefused] = useState(false);
  const reached = useRef(0);
  const moved = useRef(moves);
  moved.current = moves;
  const current = useRef<Draft | null>(null);
  /** A finished draft, which the page may still name for a moment: a late piece or tap must not bring it back. */
  const forgotten = useRef<string | null>(null);
  current.current = draft && draft.id !== forgotten.current ? { ...draft, marks: [...marks] } : null;

  const save = useCallback(async (): Promise<void> => {
    const target = current.current;
    if (!session || !target || session.state !== 'running') return;
    const recording = withMoves(session.snapshot(), moved.current);
    const from = reached.current;
    const to = Math.floor(recording.levels.length * recording.frameSeconds);
    if (to <= from) return;
    reached.current = to;
    const now = Date.now();
    try {
      await saveDraftPart({ ...target, updatedAt: now }, sliceRecording(recording, from, to));
      // The recording may have been finished, and its draft deleted, while this piece was on its way.
      if (current.current?.id !== target.id) return void (await deleteDraft(target.id));
      setSavedAt(now);
      setRefused(false);
    } catch {
      reached.current = Math.min(reached.current, from);
      setRefused(true);
    }
  }, [session]);

  useEffect(() => {
    if (!session) return;
    reached.current = 0;
    const timer = setInterval(() => void save(), SAVE_EVERY_MS);
    const hidden = (): void => void (document.visibilityState === 'hidden' && save());
    document.addEventListener('visibilitychange', hidden);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [session, save]);

  useEffect(() => {
    if (current.current && marks.length > 0) void saveDraft(current.current).catch(() => undefined);
  }, [marks]);

  const forget = useCallback(() => {
    const id = current.current?.id;
    forgotten.current = id ?? null;
    current.current = null;
    setSavedAt(null);
    if (id) void deleteDraft(id).catch(() => undefined);
  }, []);

  return { savedAt, refused, forget };
}
