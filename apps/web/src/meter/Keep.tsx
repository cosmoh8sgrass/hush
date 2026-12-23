import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Recording } from '@u1-hush/acoustics';
import { Notice } from '../components/Notice';
import { conditionsNote, NO_CONDITIONS, type Conditions } from './conditions';
import { ConditionsForm } from './ConditionsForm';
import { recordingFileName } from './files';
import type { Picture } from './picture';
import { SaveData } from './SaveData';
import { SharePicture } from './SharePicture';
import { lastConditions, saveMeasurement, updateMeasurement, type MeasurementKind } from './store';

/** What makes a result a measurement of this device's owner. Null for a file somebody opened to look at. */
export interface KeepAs {
  id: string;
  kind: MeasurementKind;
  /** Level of the room, where it was recorded on its own. */
  roomDb?: number | null;
  /** What the owner said about it before. */
  conditions?: Conditions;
}

interface KeepProps {
  as: KeepAs | null;
  recordings: Recording[];
  labels: string[];
  /** One line for the list of earlier measurements. */
  headline: string;
  picture: (conditions: Conditions) => Picture;
  /** Told once the measurement is on the disk. */
  onKept?: () => void;
  /** What else can be done with it, with what the owner said about it. */
  children?: (conditions: Conditions) => ReactNode;
}

/** Keeps a finished measurement on this device, and lets its owner describe it, share it and save it as a file. */
export function Keep({ as, recordings, labels, headline, picture, onKept, children }: KeepProps) {
  const [conditions, setConditions] = useState<Conditions | null>(as?.conditions ?? (as ? null : NO_CONDITIONS));
  const [refused, setRefused] = useState(false);

  useEffect(() => {
    // Most owners measure with one phone, on one shelf: what they said last time is the best guess.
    if (conditions === null) lastConditions().then(setConditions, () => setConditions(NO_CONDITIONS));
  }, [conditions]);

  const told = useRef(onKept);
  told.current = onKept;
  const id = as?.id;
  const kind = as?.kind;
  const roomDb = as?.roomDb ?? null;
  const onDisk = useRef<Recording[] | null>(null);
  useEffect(() => {
    if (!id || !kind || conditions === null) return;
    const measurement = { id, kind, startedAt: Date.parse(recordings[0]!.startedAt), headline, conditions, roomDb };
    // The recordings once; after that only what the owner types about them.
    const saved = onDisk.current === recordings ? updateMeasurement(measurement) : saveMeasurement(measurement, recordings);
    saved.then(
      () => {
        onDisk.current = recordings;
        setRefused(false);
        told.current?.();
      },
      () => setRefused(true),
    );
  }, [id, kind, roomDb, headline, conditions, recordings]);

  const said = conditions ?? NO_CONDITIONS;
  const drawn = useMemo(() => picture(said), [picture, said]);
  const noted = useMemo(() => {
    const note = conditionsNote(said);
    return note ? recordings.map((r) => ({ ...r, note })) : recordings;
  }, [recordings, said]);

  return (
    <div className="hm-keep">
      {refused ? (
        <Notice tone="warning" title="This browser does not keep the measurement.">
          A private window often does not. Save the data as a file before you close the page.
        </Notice>
      ) : null}
      {conditions ? <ConditionsForm value={conditions} onChange={setConditions} /> : null}
      {children?.(said)}
      <div className="hm-actions">
        <SharePicture picture={drawn} name={recordingFileName(recordings[0]!, labels[0] ?? 'result', 'png')} />
      </div>
      <SaveData recordings={noted} labels={labels} />
    </div>
  );
}
