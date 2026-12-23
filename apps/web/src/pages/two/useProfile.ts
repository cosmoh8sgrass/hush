import { useEffect, useRef, useState } from 'react';
import { openProfile, type PlateProfile, type ProfileDesk } from '../../engine/profile';
import type { Pick } from './picks';

export interface Planning {
  plates: string[];
  /** 0 to 1. */
  progress: number;
  /** The plate asked for. Null until it is planned. */
  planned: PlateProfile | null;
  failed: string | null;
}

const NOTHING: Planning = { plates: [], progress: 0, planned: null, failed: null };

/** Plans a file as it is, off the page's own thread. */
export function useProfile(pick: Pick | null): Planning {
  const [state, setState] = useState(NOTHING);
  const desk = useRef<ProfileDesk | null>(null);
  const asked = useRef<string | undefined>(undefined);
  const { file, plate } = pick ?? {};
  useEffect(() => {
    setState(NOTHING);
    if (!file) return;
    asked.current = plate;
    desk.current = openProfile(file, plate, (event) =>
      setState((now) => {
        if (event.type === 'opened') return { ...now, plates: event.plates };
        if (event.type === 'progress') return { ...now, progress: event.fraction };
        if (event.type === 'planned') return { ...now, progress: 1, planned: event };
        return { ...now, planned: null, failed: event.message };
      }),
    );
    return () => desk.current?.close();
  }, [file]);
  useEffect(() => {
    if (plate === undefined || plate === asked.current) return;
    asked.current = plate;
    setState((now) => ({ ...now, progress: 0, planned: null, failed: null }));
    desk.current?.plan(plate);
  }, [plate]);
  return state;
}
