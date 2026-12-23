/** What this browser can write a video as. */

/**
 * Best first. An mp4 with H.264 and AAC plays on every phone and in every chat; Firefox, and a
 * Chromium without the licensed codecs, write webm. An mp4 of whatever else the browser has comes last.
 */
const KINDS: ReadonlyArray<{ box: string; video: string; audio: string }> = [
  { box: 'video/mp4', video: 'avc1.64001f', audio: 'mp4a.40.2' },
  { box: 'video/mp4', video: 'avc1.42001f', audio: 'mp4a.40.2' },
  { box: 'video/mp4', video: 'avc1.42E01E', audio: 'mp4a.40.2' },
  { box: 'video/webm', video: 'vp9', audio: 'opus' },
  { box: 'video/webm', video: 'vp8', audio: 'opus' },
  { box: 'video/webm', video: '', audio: '' },
  { box: 'video/mp4', video: '', audio: '' },
];

export function videoType(sound: boolean, can: (type: string) => boolean): string | null {
  const types = KINDS.map(({ box, video, audio }) => (video === '' ? box : `${box};codecs=${sound ? `${video},${audio}` : video}`));
  return types.find(can) ?? null;
}

/** Null where the browser cannot record a canvas at all. */
export function recordingType(sound: boolean): string | null {
  if (typeof MediaRecorder === 'undefined' || !('captureStream' in HTMLCanvasElement.prototype)) return null;
  return videoType(sound, (type) => MediaRecorder.isTypeSupported(type));
}

export const endingOf = (type: string): 'mp4' | 'webm' => (type.startsWith('video/mp4') ? 'mp4' : 'webm');
