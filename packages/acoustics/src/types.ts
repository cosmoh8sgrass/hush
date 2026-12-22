/**
 * Data contracts shared by the capture controller, the analysis and the UI.
 */

import type { StepTest } from './steptest.js';
import type { PhoneMove } from './stillness.js';

/**
 * Predicted schedule of an A/B test print, as exported by the Hush planner.
 * Times are seconds from print start.
 */
export interface PlanTimeline {
  totalSeconds: number;
  /**
   * When the first layer is predicted to begin, seconds from print start. The heating before it
   * can take minutes more or less than predicted, so this is the first moment worth timing.
   */
  firstLayerSeconds?: number;
  /**
   * The segments are a record of what the owner switched by hand, not a prediction: the wait after
   * each switch is already outside them, and nothing has to be left out at their ends.
   */
  switchedByHand?: boolean;
  /** Layer numbers and tool changes along the print, from `planProgress`. For saying what printed when, not for the A/B analysis. */
  progress?: PlanStep[];
  segments: PlanSegment[];
}

/** A point of the print: a layer begins, and so many tool changes follow before the next point. */
export interface PlanStep {
  /** As the printer shows it, counted from 1. */
  layer: number;
  start: number;
  toolChanges: number;
}

/** A moment the owner marked: something the plan predicts, seen at a known time of the recording. */
export interface SyncPoint {
  planSeconds: number;
  recordingSeconds: number;
}

export interface PlanSegment {
  quiet: boolean;
  /** Policy id of the segment, e.g. "normal" or "night". */
  level: string;
  start: number;
  end: number;
  /** Number of the segment's first layer as the printer shows it, counted from 1. */
  layer?: number;
}

/** One thump or clunk found in a fast level trace. */
export interface Impulse {
  /** Start of the frame in which the level jumped, seconds from the start of the trace. */
  timeSeconds: number;
  /** Highest fast-frame level reached, dBFS(A). */
  peakDb: number;
  /** Peak above the level just before the jump, dB. */
  riseDb: number;
}

/** Third-octave band levels over time, one row per frame. */
export interface BandTrace {
  frameSeconds: number;
  /** Nominal band centres in Hz. */
  centresHz: number[];
  /** `frames × centresHz.length` values, row by row, dBFS unweighted. NaN: no data. */
  levels: Float32Array;
}

/** The most prominent tone of each frame, if any. */
export interface ToneTrace {
  frameSeconds: number;
  /** Hz; NaN where no tone stood out. */
  frequencyHz: Float32Array;
  /** dB above the surrounding noise; NaN where no tone stood out. */
  prominenceDb: Float32Array;
}

/**
 * What the analysis works on: a level per frame and optional extras.
 * Only `frameSeconds` and `levels` are required.
 */
export interface LevelTrace {
  frameSeconds: number;
  /** dBFS(A) per frame. NaN marks frames with no audio (the page was suspended). */
  levels: Float32Array;
  /** Impulses, if already detected. Otherwise they are detected from `levels` when frames are 250 ms or shorter. */
  impulses?: Impulse[];
  bands?: BandTrace;
  tones?: ToneTrace;
  /** Start times, in whole seconds from the start of the trace, of seconds that held clipped samples. */
  clippedSeconds?: number[];
  /** Level of the room with the printer idle, dBFS(A), if it was measured. */
  backgroundDb?: number;
  /** Whether the browser reported automatic gain control as on. */
  agcActive?: boolean | 'unknown';
  /** Moments the owner marked during the recording, in any order. */
  sync?: SyncPoint[];
  /** When the phone was moved, if it could tell. Missing: it could not. Empty: it was not. */
  moves?: PhoneMove[];
  /** What this phone made of a step of known size from its own speaker, if it was asked. */
  stepTest?: StepTest;
}

/** Microphone processing switches, as requested or as the browser reports them. */
export interface AudioProcessingSettings {
  echoCancellation?: boolean;
  noiseSuppression?: boolean;
  autoGainControl?: boolean;
  sampleRate?: number;
  channelCount?: number;
}

/** A stretch with no audio, already filled with NaN frames in the trace. */
export interface RecordingGap {
  atSeconds: number;
  seconds: number;
}

/**
 * A finished or in-progress measurement: the reduced data only. It never
 * contains audio samples.
 */
export interface Recording extends LevelTrace {
  format: 'hush-recording';
  version: 1;
  /** ISO 8601 time of the first sample. */
  startedAt: string;
  sampleRate: number;
  /** Length of the trace in seconds, gaps included. */
  durationSeconds: number;
  requested: AudioProcessingSettings;
  granted: AudioProcessingSettings;
  agcActive: boolean | 'unknown';
  noiseSuppressionActive: boolean | 'unknown';
  echoCancellationActive: boolean | 'unknown';
  /** 'worklet', 'script-processor', or 'offline' for data that did not come from a microphone. */
  processor: string;
  clippedSeconds: number[];
  clippedSamples: number;
  /** Largest absolute sample value seen, 1.0 = full scale. */
  peak: number;
  gaps: RecordingGap[];
  /** Browser user agent string, kept so readings can be grouped by phone model. Optional. */
  userAgent?: string;
  /** Free text from the owner: phone, distance, room. */
  note?: string;
  /** The plan the print followed, so a recording sent to us is self-contained. */
  plan?: PlanTimeline;
}
