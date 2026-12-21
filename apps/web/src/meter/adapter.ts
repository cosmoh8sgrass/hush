/**
 * The seam between the noise meter page and the measurement library.
 *
 * `@u1-hush/acoustics` is still being written and its API is not final, so the page is
 * built against this small interface instead. Connecting the meter means replacing
 * `meterAdapter` below with an implementation backed by that library; the page does not
 * change. Until then the adapter reports that it is not connected and the page takes no
 * readings. It must never invent one.
 */
import type { PlanTimeline } from '../engine';

export interface LevelReading {
  /** Milliseconds since the microphone was opened. */
  atMs: number;
  /**
   * A-weighted level in decibels relative to this phone's full scale. Phones are not
   * calibrated, so the number compares one moment with another on the same phone in the
   * same spot. It is not a sound pressure level.
   */
  dbRelative: number;
  /** True when the input hit full scale and the reading is too low as a result. */
  clipping: boolean;
}

export interface MicrophoneCheck {
  ok: boolean;
  /** Plain sentences, shown as they are: "The input is clipping. Move the phone further away." */
  problems: string[];
}

/** Level over all stretches of one kind. */
export interface StretchSummary {
  quiet: boolean;
  level: string;
  seconds: number;
  /** Equivalent continuous level over those seconds, in the same relative decibels as the readings. */
  leqDbRelative: number;
}

export interface MeterRecording {
  durationSeconds: number;
  stretches: StretchSummary[];
  /**
   * Quiet minus normal, in decibels. Negative means the quiet stretches measured lower.
   * A difference of two relative levels is a real decibel difference, which is why this
   * number is meaningful even on an uncalibrated phone. Null when the recording did not
   * cover both kinds of stretch.
   */
  differenceDb: number | null;
  /** The raw readings and the summary as a file the owner can keep or share. */
  exportFile(): { blob: Blob; fileName: string };
}

/** An open microphone. */
export interface MeterInput {
  /** Subscribe to the live level, a few times a second. Returns the unsubscribe function. */
  onLevel(listener: (reading: LevelReading) => void): () => void;
  /** Listen briefly and report whether the input is usable. */
  check(): Promise<MicrophoneCheck>;
  /** Start keeping readings. With a plan, each reading is filed under the stretch printing at that time. */
  startRecording(plan: PlanTimeline | null): void;
  stopRecording(): Promise<MeterRecording>;
  /** Release the microphone. */
  close(): void;
}

export interface MeterAdapter {
  /** False when no measurement library is wired in. */
  readonly connected: boolean;
  /** Ask for the microphone and open it. Rejects with a message that can be shown as it is. */
  open(): Promise<MeterInput>;
}

export const NOT_CONNECTED_MESSAGE = 'Meter not connected in this build';

export const meterAdapter: MeterAdapter = {
  connected: false,
  open() {
    return Promise.reject(new Error(NOT_CONNECTED_MESSAGE));
  },
};
