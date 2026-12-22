/**
 * Judging the five-second microphone self-test. Pure, so the wording and the
 * thresholds are covered by tests; the capture controller only supplies the numbers.
 */

import { interpretTrackSettings } from './recording.js';
import type { AudioProcessingSettings } from './types.js';

/**
 * Below this the signal is within about 13 dB of the noise floor of 16-bit
 * capture (−98 dBFS), where the converter's own noise starts to mask
 * differences. Usually it means the microphone is covered or the phone is too far away.
 */
export const TOO_QUIET_DB = -85;

/** At or below this the input is digital silence: muted, or blocked by the system. */
export const SILENT_DB = -140;

export interface CheckMeasurement {
  sampleRate: number;
  requested: AudioProcessingSettings;
  granted: AudioProcessingSettings;
  /** 'worklet' or 'script-processor'. */
  processor: string;
  /** Seconds of audio analysed. */
  seconds: number;
  /** LAeq over the test, dBFS(A). */
  levelDb: number;
  /** L10 of the fast frames: what the loudest tenth of the test was above, dBFS(A). */
  loudDb: number;
  /** L90 of the fast frames: the quietest tenth of the test, dBFS(A). */
  floorDb: number;
  /** Largest absolute sample, 1.0 = full scale. */
  peak: number;
  clippedSamples: number;
}

export interface AcquireCheckResult extends CheckMeasurement {
  agcActive: boolean | 'unknown';
  noiseSuppressionActive: boolean | 'unknown';
  echoCancellationActive: boolean | 'unknown';
  clipping: boolean;
  tooQuiet: boolean;
  silent: boolean;
  /** False when a measurement taken now would be meaningless. */
  usable: boolean;
  /** One line for the owner. */
  verdict: string;
  warnings: string[];
}

export function assessCheck(m: CheckMeasurement): AcquireCheckResult {
  const interpreted = interpretTrackSettings(m.granted);
  const silent = !(m.peak > 0) || !(m.levelDb > SILENT_DB);
  const clipping = m.clippedSamples > 0;
  const tooQuiet = !silent && m.levelDb < TOO_QUIET_DB;
  const rate = `${(m.sampleRate / 1000).toFixed(m.sampleRate % 1000 === 0 ? 0 : 1)} kHz`;
  const level = `${m.levelDb.toFixed(1)} dBFS(A)`;

  let verdict: string;
  let usable = true;
  if (silent) {
    usable = false;
    verdict = 'Not usable: no signal is arriving from the microphone. Check that the browser may use it and that it is not muted.';
  } else if (clipping) {
    usable = false;
    verdict = 'Not usable here: the input is clipping. Move the phone further from the printer and test again.';
  } else if (tooQuiet) {
    usable = false;
    verdict = `Not usable: the signal is very weak (${level}). Uncover the microphone or move the phone closer.`;
  } else if (interpreted.agcActive === true || interpreted.noiseSuppressionActive === true) {
    verdict = `Usable with care: ${rate}, level ${level}, no clipping, but the browser kept voice processing on, so differences will read smaller than they are.`;
  } else if (interpreted.agcActive === 'unknown') {
    verdict = `Ready, with one unknown: ${rate}, level ${level}, no clipping. This browser does not say whether automatic gain control is off.`;
  } else {
    verdict = `Ready: ${rate}, microphone processing off, level ${level}, no clipping.`;
  }

  return { ...m, ...interpreted, clipping, tooQuiet, silent, usable, verdict };
}
