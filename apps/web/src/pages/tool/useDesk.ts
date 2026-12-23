import { useCallback, useEffect, useRef, useState } from 'react';
import { EngineError, isCancelled, openDesk, type Desk, type FileInfo, type HushRun, type MeasureRequest, type PrintShape, type RunRequest, type Stage } from '../../engine';
import { learn, type KnownTimes } from './answer';

export interface DeskState {
  info: FileInfo | null;
  times: KnownTimes;
  /** What each plate looks like, by its name. */
  shapes: Readonly<Record<string, PrintShape>>;
  /** Null when there is nothing to wait for. */
  progress: { fraction: number; stage: Stage } | null;
  error: Error | EngineError | null;
}

const EMPTY: DeskState = { info: null, times: {}, shapes: {}, progress: null, error: null };

export interface OpenDesk extends DeskState {
  measure: (request: MeasureRequest) => void;
  make: (request: RunRequest) => Promise<HushRun>;
  trace: Desk['trace'];
}

/** Opens a file at its own desk, for as long as the component is on the page. */
export function useDesk(file: File): OpenDesk {
  const [state, setState] = useState<DeskState>(EMPTY);
  const desk = useRef<Desk | null>(null);

  useEffect(() => {
    setState(EMPTY);
    // The engine reports progress more often than the screen is drawn.
    let progress: DeskState['progress'] = null;
    let frame = 0;
    const opened = openDesk(file, {
      onOpen: (info) => setState((s) => ({ ...s, info })),
      onMeasured: (measured) => {
        progress = null;
        setState((s) => ({ ...s, times: learn(s.times, measured), progress: null }));
      },
      onShape: (plate, shape) => setState((s) => ({ ...s, shapes: { ...s.shapes, [plate]: shape } })),
      onProgress: (fraction, stage) => {
        progress = { fraction, stage };
        frame ||= requestAnimationFrame(() => {
          frame = 0;
          setState((s) => ({ ...s, progress }));
        });
      },
      onFail: (error) => {
        progress = null;
        setState((s) => ({ ...s, progress: null, error }));
      },
    });
    desk.current = opened;
    return () => {
      cancelAnimationFrame(frame);
      opened.close();
      desk.current = null;
    };
  }, [file]);

  const measure = useCallback((request: MeasureRequest) => {
    setState((s) => (s.error ? { ...s, error: null } : s));
    desk.current?.measure(request);
  }, []);
  const make = useCallback((request: RunRequest) => desk.current!.make(request), []);
  const trace = useCallback<Desk['trace']>((outcome, layer) => desk.current!.trace(outcome, layer), []);
  return { ...state, measure, make, trace };
}

export type Made = { key: string; run: HushRun } | null;

/**
 * Keeps the quiet file in step with the page: whenever `key` changes and the page has come to
 * rest, the file is made again. `made` is the last one, also while the next is on its way.
 */
export function useQuietFile(desk: OpenDesk, key: string | null, request: RunRequest | null, resting: boolean): { made: Made; error: Error | null } {
  const [made, setMade] = useState<Made>(null);
  const [error, setError] = useState<Error | null>(null);
  const latest = useRef(request);
  latest.current = request;
  const { make } = desk;

  const madeKey = made?.key ?? null;
  useEffect(() => {
    if (key === null || !resting || key === madeKey || !latest.current) return;
    let live = true;
    make(latest.current).then(
      (run) => {
        if (!live) return;
        setError(null);
        setMade({ key, run });
      },
      (reason: unknown) => {
        if (live && !isCancelled(reason)) setError(reason instanceof Error ? reason : new Error(String(reason)));
      },
    );
    return () => {
      live = false;
    };
  }, [key, madeKey, resting, make]);
  return { made, error };
}
