import { exportRecording, importRecording, type Recording } from '@u1-hush/acoustics';

function stamp(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso);
  return match ? `${match[1]}${match[2]}${match[3]}-${match[4]}${match[5]}` : 'undated';
}

/** File name for a saved recording: the label and when it started, "hush-ab-20261221-2304.json". */
export function recordingFileName(recording: Recording, label: string): string {
  return `hush-${label}-${stamp(recording.startedAt)}.json`;
}

/** Saves the level trace as JSON on this device. It holds levels, never audio. */
export function downloadRecording(recording: Recording, label: string): void {
  const blob = new Blob([exportRecording(recording)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = recordingFileName(recording, label);
  document.body.append(link);
  link.click();
  link.remove();
  // Revoked on a later task, once the browser has started the download.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Reads a file saved by "Download data". Rejects with a sentence the owner can read. */
export async function readRecordingFile(file: File): Promise<Recording> {
  let text: string;
  try {
    text = await file.text();
  } catch {
    throw new Error('The file could not be read.');
  }
  try {
    return importRecording(text);
  } catch {
    throw new Error(`"${file.name}" is not a recording saved by the Hush meter.`);
  }
}
