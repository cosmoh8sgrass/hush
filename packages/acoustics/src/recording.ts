/**
 * The Recording an owner can save and send: building it from the analyzer,
 * and a compact JSON form.
 *
 * Size. Levels are stored as 16-bit integers in hundredths of a dB, band
 * levels as bytes in half-dB steps, both base64. A three-hour print comes to
 * roughly 0.7 MB of JSON. No audio is in it: the smallest time unit is a
 * 125 ms level value.
 */

import type { StreamAnalyzer } from './analyzer.js';
import { base64ToBytes, bytesToBase64 } from './base64.js';
import { validatePlan } from './plan.js';
import { readStepTest, type StepTest } from './steptest.js';
import type { PhoneMove } from './stillness.js';
import type { AudioProcessingSettings, BandTrace, Impulse, PlanTimeline, Recording, RecordingGap, SyncPoint, ToneTrace } from './types.js';

/** Stored for a level that is NaN (no audio). */
const LEVEL_MISSING = -32768;
/** Lowest band level a byte can hold, dB; code 0 is reserved for "no data". */
const BAND_FLOOR_DB = -120;
const BAND_STEP_DB = 0.5;
const PROMINENCE_STEP_DB = 0.25;

function encodeLevels(levels: Float32Array): string {
  const bytes = new Uint8Array(levels.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < levels.length; i++) {
    const v = levels[i]!;
    const q = v === v ? Math.max(-32767, Math.min(32767, Math.round(v * 100))) : LEVEL_MISSING;
    view.setInt16(i * 2, q, true);
  }
  return bytesToBase64(bytes);
}

function decodeLevels(text: string): Float32Array {
  const bytes = base64ToBytes(text);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float32Array(bytes.length >> 1);
  for (let i = 0; i < out.length; i++) {
    const q = view.getInt16(i * 2, true);
    out[i] = q === LEVEL_MISSING ? NaN : q / 100;
  }
  return out;
}

function encodeBands(levels: Float32Array): string {
  const bytes = new Uint8Array(levels.length);
  for (let i = 0; i < levels.length; i++) {
    const v = levels[i]!;
    bytes[i] = v === v ? Math.max(1, Math.min(255, Math.round((v - BAND_FLOOR_DB) / BAND_STEP_DB) + 1)) : 0;
  }
  return bytesToBase64(bytes);
}

function decodeBands(text: string): Float32Array {
  const bytes = base64ToBytes(text);
  const out = new Float32Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) out[i] = bytes[i] === 0 ? NaN : BAND_FLOOR_DB + (bytes[i]! - 1) * BAND_STEP_DB;
  return out;
}

function encodeTones(tones: ToneTrace): { hz: string; prominence: string } {
  const n = tones.frequencyHz.length;
  const hz = new Uint8Array(n * 2);
  const view = new DataView(hz.buffer);
  const prominence = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const f = tones.frequencyHz[i]!;
    if (f !== f) continue;
    view.setUint16(i * 2, Math.max(1, Math.min(65535, Math.round(f))), true);
    prominence[i] = Math.max(0, Math.min(255, Math.round(tones.prominenceDb[i]! / PROMINENCE_STEP_DB)));
  }
  return { hz: bytesToBase64(hz), prominence: bytesToBase64(prominence) };
}

function decodeTones(frameSeconds: number, hzText: string, prominenceText: string): ToneTrace {
  const hz = base64ToBytes(hzText);
  const view = new DataView(hz.buffer, hz.byteOffset, hz.byteLength);
  const prominence = base64ToBytes(prominenceText);
  const n = Math.min(hz.length >> 1, prominence.length);
  const frequencyHz = new Float32Array(n);
  const prominenceDb = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const f = view.getUint16(i * 2, true);
    frequencyHz[i] = f === 0 ? NaN : f;
    prominenceDb[i] = f === 0 ? NaN : prominence[i]! * PROMINENCE_STEP_DB;
  }
  return { frameSeconds, frequencyHz, prominenceDb };
}

const round = (value: number, digits: number) => {
  const f = Math.pow(10, digits);
  return Math.round(value * f) / f;
};

/** What the parts of the file are, for whoever opens it without this package. */
const ABOUT = {
  file: 'What a phone heard, measured by the Hush noise meter. Levels only, never audio. The meter can also save the same numbers as a plain table (CSV).',
  levels: 'One level per 125 ms, dBFS(A): decibels below the loudest this phone can record, weighted like hearing. Not a true sound level; only differences count. Base64 of signed 16-bit integers, low byte first, in hundredths of a dB; -32768 means nothing was heard.',
  bands: 'Third-octave levels, one row per second, a value for each of centresHz, dBFS without weighting. Base64 of bytes: 0 means no data, n means -120 + (n - 1) / 2 dB.',
  tones: 'Per second, the tone that stood out most. hz: base64 of unsigned 16-bit integers, low byte first, 0 for none. prominence: base64 of bytes, quarters of a dB above the noise around it.',
  gaps: 'When the phone did not listen: [seconds from the start, seconds long].',
  clippedSeconds: 'Seconds in which the sound was too loud for the microphone.',
  moves: 'When the phone was moved: [seconds from the start, seconds long]. Missing when the phone could not tell.',
  stepTest: 'Speaker test, if it was made: how large a step in loudness the phone played to itself and how large it heard it, dB.',
  sync: 'Times the owner marked: [seconds of the print, seconds of the recording].',
  plan: 'What the print does when, in seconds from its start.',
};

/** The JSON text of a recording. `about` adds a description of every part, for a file that an owner keeps. */
export function exportRecording(recording: Recording, options: { about?: boolean } = {}): string {
  const out: Record<string, unknown> = {
    ...(options.about ? { about: ABOUT } : {}),
    format: 'hush-recording',
    version: 1,
    startedAt: recording.startedAt,
    sampleRate: recording.sampleRate,
    durationSeconds: round(recording.durationSeconds, 3),
    processor: recording.processor,
    requested: recording.requested,
    granted: recording.granted,
    agcActive: recording.agcActive,
    noiseSuppressionActive: recording.noiseSuppressionActive,
    echoCancellationActive: recording.echoCancellationActive,
    peak: round(recording.peak, 4),
    clippedSamples: recording.clippedSamples,
    clippedSeconds: recording.clippedSeconds,
    gaps: recording.gaps.map((g) => [round(g.atSeconds, 3), round(g.seconds, 3)]),
    frameSeconds: recording.frameSeconds,
    levels: { encoding: 'int16le-centidb-base64', count: recording.levels.length, data: encodeLevels(recording.levels) },
  };
  if (recording.bands) {
    out.bands = {
      encoding: 'uint8-halfdb-from-minus120-base64',
      frameSeconds: recording.bands.frameSeconds,
      centresHz: recording.bands.centresHz,
      data: encodeBands(recording.bands.levels),
    };
  }
  if (recording.tones) {
    out.tones = { encoding: 'uint16le-hz+uint8-quarterdb-base64', frameSeconds: recording.tones.frameSeconds, ...encodeTones(recording.tones) };
  }
  if (recording.impulses) {
    out.impulses = recording.impulses.map((i) => [round(i.timeSeconds, 3), round(i.peakDb, 2), round(i.riseDb, 2)]);
  }
  if (recording.backgroundDb !== undefined) out.backgroundDb = round(recording.backgroundDb, 2);
  if (recording.userAgent !== undefined) out.userAgent = recording.userAgent;
  if (recording.note !== undefined) out.note = recording.note;
  if (recording.plan) out.plan = recording.plan;
  if (recording.moves) out.moves = recording.moves.map((m) => [round(m.atSeconds, 1), round(m.seconds, 1)]);
  if (recording.stepTest) {
    const { verdict, playedDb, heardDb } = recording.stepTest;
    out.stepTest = { verdict, playedDb, heardDb: heardDb === null ? null : round(heardDb, 2) };
  }
  if (recording.sync) out.sync = recording.sync.map((p) => [round(p.planSeconds, 1), round(p.recordingSeconds, 1)]);
  return JSON.stringify(out);
}

function flag(value: unknown): boolean | 'unknown' {
  return value === true || value === false ? value : 'unknown';
}

/** Reads a recording from the text `exportRecording` wrote, or from its parsed form. Throws on anything else. */
export function importRecording(input: string | object): Recording {
  const o = (typeof input === 'string' ? JSON.parse(input) : input) as Record<string, any>;
  if (!o || o.format !== 'hush-recording') throw new Error('not a Hush recording');
  if (o.version !== 1) throw new Error(`unsupported recording version ${String(o.version)}`);
  if (!o.levels || typeof o.levels.data !== 'string' || !(o.frameSeconds > 0)) throw new Error('recording has no level trace');

  const recording: Recording = {
    format: 'hush-recording',
    version: 1,
    startedAt: String(o.startedAt ?? ''),
    sampleRate: Number(o.sampleRate),
    durationSeconds: Number(o.durationSeconds),
    processor: String(o.processor ?? 'unknown'),
    requested: (o.requested ?? {}) as AudioProcessingSettings,
    granted: (o.granted ?? {}) as AudioProcessingSettings,
    agcActive: flag(o.agcActive),
    noiseSuppressionActive: flag(o.noiseSuppressionActive),
    echoCancellationActive: flag(o.echoCancellationActive),
    peak: Number(o.peak ?? 0),
    clippedSamples: Number(o.clippedSamples ?? 0),
    clippedSeconds: Array.isArray(o.clippedSeconds) ? o.clippedSeconds.map(Number) : [],
    gaps: Array.isArray(o.gaps) ? o.gaps.map((g: number[]): RecordingGap => ({ atSeconds: Number(g[0]), seconds: Number(g[1]) })) : [],
    frameSeconds: Number(o.frameSeconds),
    levels: decodeLevels(o.levels.data),
  };
  if (o.bands && typeof o.bands.data === 'string' && Array.isArray(o.bands.centresHz)) {
    const bands: BandTrace = {
      frameSeconds: Number(o.bands.frameSeconds),
      centresHz: o.bands.centresHz.map(Number),
      levels: decodeBands(o.bands.data),
    };
    recording.bands = bands;
  }
  if (o.tones && typeof o.tones.hz === 'string' && typeof o.tones.prominence === 'string') {
    recording.tones = decodeTones(Number(o.tones.frameSeconds), o.tones.hz, o.tones.prominence);
  }
  if (Array.isArray(o.impulses)) {
    recording.impulses = o.impulses.map((i: number[]): Impulse => ({ timeSeconds: Number(i[0]), peakDb: Number(i[1]), riseDb: Number(i[2]) }));
  }
  if (typeof o.backgroundDb === 'number') recording.backgroundDb = o.backgroundDb;
  if (typeof o.userAgent === 'string') recording.userAgent = o.userAgent;
  if (typeof o.note === 'string') recording.note = o.note;
  if (o.plan) recording.plan = validatePlan(o.plan);
  if (Array.isArray(o.sync)) {
    recording.sync = o.sync.map((p: number[]): SyncPoint => ({ planSeconds: Number(p[0]), recordingSeconds: Number(p[1]) }));
  }
  if (Array.isArray(o.moves)) recording.moves = o.moves.map((m: number[]): PhoneMove => ({ atSeconds: Number(m[0]), seconds: Number(m[1]) }));
  const stepTest = readStepTest(o.stepTest);
  if (stepTest) recording.stepTest = stepTest;
  return recording;
}

export interface TrackInterpretation {
  agcActive: boolean | 'unknown';
  noiseSuppressionActive: boolean | 'unknown';
  echoCancellationActive: boolean | 'unknown';
  /** Plain-language warnings for the owner, empty when all processing is confirmed off. */
  warnings: string[];
}

/**
 * Reads what the browser actually granted. Asking for processing to be off is
 * only a request: some browsers ignore it and some do not report the outcome.
 * What a browser leaves open is no warning once the phone passed the speaker test.
 */
export function interpretTrackSettings(granted: AudioProcessingSettings, stepTest?: StepTest): TrackInterpretation {
  const agcActive = flag(granted.autoGainControl);
  const noiseSuppressionActive = flag(granted.noiseSuppression);
  const echoCancellationActive = flag(granted.echoCancellation);
  const warnings: string[] = [];
  const tested = stepTest?.verdict === 'true';
  if (agcActive === true) {
    warnings.push(
      'Automatic gain control is on and the browser would not turn it off. It turns quiet sounds up and loud sounds down, so differences will read smaller than they are.',
    );
  } else if (agcActive === 'unknown' && !tested) {
    warnings.push(
      'This browser does not report whether automatic gain control is off. If it is on, differences will read smaller than they are.',
    );
  }
  if (noiseSuppressionActive === true) {
    warnings.push('Noise suppression is on and the browser would not turn it off. It removes steady noise such as fans and motors, which is the sound being measured.');
  } else if (noiseSuppressionActive === 'unknown' && !tested) {
    warnings.push('This browser does not report whether noise suppression is off.');
  }
  if (echoCancellationActive === true) {
    warnings.push('Echo cancellation is on. On many phones this also switches on other voice processing.');
  }
  return { agcActive, noiseSuppressionActive, echoCancellationActive, warnings };
}

export interface RecordingMeta {
  startedAt: Date | string;
  requested?: AudioProcessingSettings;
  granted?: AudioProcessingSettings;
  processor?: string;
  userAgent?: string;
  note?: string;
  backgroundDb?: number;
  plan?: PlanTimeline;
  stepTest?: StepTest;
}

/** Packages what an analyzer has reduced so far as a Recording. */
export function buildRecording(analyzer: StreamAnalyzer, meta: RecordingMeta): Recording {
  const trace = analyzer.toTrace();
  const granted = meta.granted ?? {};
  const interpreted = interpretTrackSettings(granted);
  const recording: Recording = {
    format: 'hush-recording',
    version: 1,
    startedAt: typeof meta.startedAt === 'string' ? meta.startedAt : meta.startedAt.toISOString(),
    sampleRate: analyzer.sampleRate,
    durationSeconds: trace.levels.length * trace.frameSeconds,
    processor: meta.processor ?? 'offline',
    requested: meta.requested ?? {},
    granted,
    agcActive: interpreted.agcActive,
    noiseSuppressionActive: interpreted.noiseSuppressionActive,
    echoCancellationActive: interpreted.echoCancellationActive,
    peak: analyzer.peak,
    clippedSamples: analyzer.clippedSamples,
    clippedSeconds: trace.clippedSeconds,
    gaps: analyzer.gaps.map((g) => ({ ...g })),
    frameSeconds: trace.frameSeconds,
    levels: trace.levels,
    bands: trace.bands,
    tones: trace.tones,
  };
  if (meta.userAgent !== undefined) recording.userAgent = meta.userAgent;
  if (meta.note !== undefined) recording.note = meta.note;
  if (meta.backgroundDb !== undefined) recording.backgroundDb = meta.backgroundDb;
  if (meta.plan) recording.plan = meta.plan;
  if (meta.stepTest) recording.stepTest = meta.stepTest;
  return recording;
}
