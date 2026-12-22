import { exportRecording, importRecording, isRecordingCsv, recordingFromCsv, recordingToCsv, type Recording } from '@u1-hush/acoustics';
import { saveBlob } from '../lib/download';

export type FileKind = 'json' | 'csv';

/** What the file picker offers. */
export const RECORDING_FILES = 'application/json,.json,text/csv,.csv';

function stamp(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso);
  return match ? `${match[1]}${match[2]}${match[3]}-${match[4]}${match[5]}` : 'undated';
}

/** File name for a saved recording: the label and when it started, "hush-ab-20261221-2304.json". */
export function recordingFileName(recording: Recording, label: string, kind: FileKind | 'png'): string {
  return `hush-${label}-${stamp(recording.startedAt)}.${kind}`;
}

/** Saves the levels on this device. The file never holds audio. */
export function downloadRecording(recording: Recording, label: string, kind: FileKind): void {
  const blob = kind === 'json' ? new Blob([exportRecording(recording, { about: true })], { type: 'application/json' }) : new Blob([recordingToCsv(recording)], { type: 'text/csv' });
  saveBlob(blob, recordingFileName(recording, label, kind));
}

/** Reads a file saved by "Save the data". Rejects with a sentence the owner can read. */
export async function readRecordingFile(file: File): Promise<Recording> {
  let text: string;
  try {
    text = await file.text();
  } catch {
    throw new Error('The file could not be read.');
  }
  // The table's own errors say what is wrong with it.
  if (isRecordingCsv(text)) return recordingFromCsv(text);
  try {
    return importRecording(text);
  } catch {
    throw new Error(`"${file.name}" is not a recording saved by the Hush meter.`);
  }
}
