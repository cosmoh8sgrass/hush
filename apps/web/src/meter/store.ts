/**
 * What the meter keeps on this device, in the browser's own database: finished measurements, and
 * the pieces of a recording that is still running, so that a night survives a page that was
 * dropped or a phone that ran empty. Levels only, never audio, and nothing leaves the device.
 */
import { decodePlan, encodePlan, exportRecording, importRecording, joinRecordings, type PlanTimeline, type Recording } from '@u1-hush/acoustics';
import { NO_CONDITIONS, type Conditions } from './conditions';
import type { Mark } from './flow';

export type MeasurementKind = 'ab' | 'quick' | 'two' | 'night' | 'speeds';

/** A recording that has not been finished: its pieces are in `parts`. */
export interface Draft {
  id: string;
  kind: 'ab' | 'night';
  startedAt: number;
  /** When the last piece was saved. */
  updatedAt: number;
  /** The print's plan as in its link, or null. */
  plan: string | null;
  marks: Mark[];
}

interface Part {
  draft: string;
  /** When the piece begins, epoch milliseconds: also what keeps the pieces in order. */
  at: number;
  data: string;
}

const NAME = 'hush-meter';
const VERSION = 1;

let opening: Promise<IDBDatabase> | null = null;

function database(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((ok, fail) => {
    const request = indexedDB.open(NAME, VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('measurements', { keyPath: 'id' });
      db.createObjectStore('files', { keyPath: 'id' });
      db.createObjectStore('drafts', { keyPath: 'id' });
      db.createObjectStore('parts', { keyPath: ['draft', 'at'] });
    };
    request.onsuccess = () => {
      // Another tab with a newer version of the page must be able to upgrade.
      request.result.onversionchange = () => {
        request.result.close();
        opening = null;
      };
      ok(request.result);
    };
    request.onerror = () => fail(request.error ?? new Error('storage refused'));
  }).catch((error: unknown) => {
    opening = null;
    throw error;
  });
  return opening;
}

/** Runs one transaction and waits until it is on the disk; the value is that of the request, if any. */
async function within<T>(stores: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => IDBRequest<T> | void): Promise<T> {
  const db = await database();
  return new Promise<T>((ok, fail) => {
    const tx = db.transaction(stores, mode);
    const request = work(tx);
    tx.oncomplete = () => ok(request ? request.result : (undefined as T));
    tx.onerror = tx.onabort = () => fail(tx.error ?? new Error('storage failed'));
  });
}

const partsOf = (draft: string): IDBKeyRange => IDBKeyRange.bound([draft, 0], [draft, Infinity]);

/** Adds a piece, and notes in the draft how far it now reaches. */
export function saveDraftPart(draft: Draft, part: Recording): Promise<void> {
  const row: Part = { draft: draft.id, at: Date.parse(part.startedAt), data: exportRecording({ ...part, plan: undefined, sync: undefined }) };
  return within<void>(['drafts', 'parts'], 'readwrite', (tx) => {
    tx.objectStore('parts').put(row);
    tx.objectStore('drafts').put(draft);
  });
}

export function saveDraft(draft: Draft): Promise<void> {
  return within<void>(['drafts'], 'readwrite', (tx) => void tx.objectStore('drafts').put(draft));
}

export function listDrafts(): Promise<Draft[]> {
  return within<Draft[]>(['drafts'], 'readonly', (tx) => tx.objectStore('drafts').getAll() as IDBRequest<Draft[]>);
}

/** The pieces of a draft as one recording, with its plan and the owner's taps. */
export async function readDraft(draft: Draft): Promise<Recording> {
  const parts = await within<Part[]>(['parts'], 'readonly', (tx) => tx.objectStore('parts').getAll(partsOf(draft.id)) as IDBRequest<Part[]>);
  return withPlan(joinRecordings(parts.map((p) => importRecording(p.data))), draft.plan, draft.marks);
}

export function deleteDraft(id: string): Promise<void> {
  return within<void>(['drafts', 'parts'], 'readwrite', (tx) => {
    tx.objectStore('drafts').delete(id);
    tx.objectStore('parts').delete(partsOf(id));
  });
}

/** The owner's taps as the analysis reads them: in seconds of the recording. */
export function withMarks(recording: Recording, marks: readonly Mark[]): Recording {
  if (marks.length === 0) return recording;
  const start = Date.parse(recording.startedAt);
  return { ...recording, sync: marks.map((m) => ({ planSeconds: m.planSeconds, recordingSeconds: (m.at - start) / 1000 })) };
}

export function withPlan(recording: Recording, plan: string | null, marks: readonly Mark[]): Recording {
  return withMarks(plan === null ? recording : { ...recording, plan: decodePlan(plan) }, marks);
}

export const newId = (kind: MeasurementKind, now: number): string => `${kind}-${now.toString(36)}-${crypto.randomUUID().slice(0, 8)}`;

export const newDraft = (kind: Draft['kind'], plan: PlanTimeline | null, now: number): Draft => ({
  id: newId(kind, now),
  kind,
  startedAt: now,
  updatedAt: now,
  plan: plan ? encodePlan(plan) : null,
  marks: [],
});

/** A finished measurement, without its recordings, which are kept next to it: a night of them is over a megabyte. */
export interface Measurement {
  id: string;
  kind: MeasurementKind;
  /** When the first recording began, epoch milliseconds. */
  startedAt: number;
  /** The result in one line, so that a list of them needs no analysis. */
  headline: string;
  conditions: Conditions;
  /** Level of the room, where it was recorded on its own, dBFS(A). */
  roomDb: number | null;
}

interface Files {
  id: string;
  /** What an owner could also have downloaded: for two prints, normal and then quiet. */
  files: string[];
}

export function saveMeasurement(measurement: Measurement, recordings: readonly Recording[]): Promise<void> {
  const row: Files = { id: measurement.id, files: recordings.map((r) => exportRecording(r)) };
  return within<void>(['measurements', 'files'], 'readwrite', (tx) => {
    tx.objectStore('files').put(row);
    tx.objectStore('measurements').put(measurement);
  });
}

/** Everything but the recordings, for a measurement that is on the disk already. */
export function updateMeasurement(measurement: Measurement): Promise<void> {
  return within<void>(['measurements'], 'readwrite', (tx) => void tx.objectStore('measurements').put(measurement));
}

/** Newest first. */
export async function listMeasurements(): Promise<Measurement[]> {
  const all = await within<Measurement[]>(['measurements'], 'readonly', (tx) => tx.objectStore('measurements').getAll() as IDBRequest<Measurement[]>);
  // One kept by an older version of the page lacks the questions that came later.
  return all.map((m) => ({ ...m, conditions: { ...NO_CONDITIONS, ...m.conditions } })).sort((a, b) => b.startedAt - a.startedAt);
}

export async function readRecordings(id: string): Promise<Recording[]> {
  const row = await within<Files | undefined>(['files'], 'readonly', (tx) => tx.objectStore('files').get(id) as IDBRequest<Files | undefined>);
  if (!row) throw new Error('The recording of this measurement is not on this device any more.');
  return row.files.map((text) => importRecording(text));
}

export function deleteMeasurement(id: string): Promise<void> {
  return within<void>(['measurements', 'files'], 'readwrite', (tx) => {
    tx.objectStore('measurements').delete(id);
    tx.objectStore('files').delete(id);
  });
}

/** What the owner said about the latest measurement, without the notes, which belong to that one. */
export async function lastConditions(): Promise<Conditions> {
  const [latest] = await listMeasurements();
  return { ...(latest?.conditions ?? NO_CONDITIONS), notes: '' };
}
