/**
 * Does this phone hear a difference as large as it is?
 *
 * The meter's one claim is a difference between two levels, and hidden gain control is the one
 * thing that can quietly shrink it: some browsers do not say whether it is on. So the phone plays a
 * noise through its own speaker that steps up and down by a known amount, and listens. Speaker,
 * room and microphone all cancel out of the step. If 12 dB comes back as 12 dB and stays there,
 * nothing evens out loud and quiet, neither at once nor over the seconds of a step.
 *
 * It cannot tell the speaker's own limiter from the microphone's gain control, which is why the
 * noise is far below full scale. Both would show as a smaller step, never as a true one.
 */

import { leq } from './levels.js';
import { mean, seededRandom } from './stats.js';

/** How much louder the loud part is than the soft part, dB. */
export const STEP_DB = 12;
const LOUD_DB = -24;
const STEP_SECONDS = 4;
const PAIRS = 3;
const SILENCE_SECONDS = 2;
/** The whole sound, silence at both ends included. */
export const STEP_TEST_SECONDS = 2 * SILENCE_SECONDS + 2 * PAIRS * STEP_SECONDS;

/** What the phone plays: silence, then loud and soft noise in turns, then silence. */
export function stepTestSound(sampleRate: number): Float32Array {
  const random = seededRandom(12);
  const out = new Float32Array(Math.round(STEP_TEST_SECONDS * sampleRate));
  const loud = Math.pow(10, LOUD_DB / 20);
  const soft = loud * Math.pow(10, -STEP_DB / 20);
  // Between 500 Hz and 4 kHz a phone speaker is at its best, and its limiter has the least to do.
  const low = 1 - Math.exp((-2 * Math.PI * 4000) / sampleRate);
  const high = 1 - Math.exp((-2 * Math.PI * 500) / sampleRate);
  let a = 0;
  let b = 0;
  let squares = 0;
  for (let i = 0; i < out.length; i++) {
    a += low * (2 * random() - 1 - a);
    b += high * (a - b);
    out[i] = a - b;
    squares += out[i]! * out[i]!;
  }
  const scale = 1 / Math.sqrt(squares / out.length);
  // Five milliseconds from one level to the next, or the step itself would click.
  const glide = 1 - Math.exp(-1 / (0.005 * sampleRate));
  let gain = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate - SILENCE_SECONDS;
    const step = Math.floor(t / STEP_SECONDS);
    const target = t < 0 || step >= 2 * PAIRS ? 0 : step % 2 === 0 ? loud : soft;
    gain += glide * (target - gain);
    out[i] = out[i]! * scale * gain;
  }
  return out;
}

export const STEP_VERDICTS = [
  /** The step came back as it was played. */
  'true',
  /** Loud and soft came back closer together, or crept towards each other. */
  'squeezed',
  /** The step came back larger, or the noise faded while it was playing: something takes steady noise away. */
  'cleaned',
  /** The phone did not hear itself well enough to say. */
  'too-soft',
  'overloaded',
] as const;
export type StepVerdict = (typeof STEP_VERDICTS)[number];

export interface StepTest {
  verdict: StepVerdict;
  playedDb: number;
  /** Null when the phone did not hear itself. */
  heardDb: number | null;
}

/** Off by more than this is not chance: a second of this noise is known to a tenth of a decibel. The rest is for the room's own noise under the soft part. */
const TOLERANCE_DB = 1.5;
const CREEP_DB = 0.6;
/** Closer to the room than this and the room would add half a decibel to the soft part. */
const CLEAR_OF_ROOM_DB = 10;
/** The room's echo of the step before, and one frame of doubt about when it began. */
const SKIP_SECONDS = 0.625;
const PART_SECONDS = 1;

/** Reads a stored test back; undefined for anything that is not one. */
export function readStepTest(stored: unknown): StepTest | undefined {
  const o = stored as Partial<StepTest> | null | undefined;
  if (!o || !STEP_VERDICTS.includes(o.verdict as StepVerdict) || !Number.isFinite(o.playedDb)) return undefined;
  return { verdict: o.verdict!, playedDb: o.playedDb!, heardDb: Number.isFinite(o.heardDb) ? o.heardDb! : null };
}

/** Whether the phone changes the size of a difference, so that no figure from it can be right. */
export const bendsLevels = (test: StepTest | undefined): boolean => test?.verdict === 'squeezed' || test?.verdict === 'cleaned';

/** Reads the test from the levels heard while the sound was played. It may start up to `lateSeconds` after the recording does. */
export function assessSteps(levels: Float32Array, frameSeconds: number, clippedSamples = 0, lateSeconds = 4): StepTest {
  const at = (seconds: number): number => Math.round(seconds / frameSeconds);
  const between = (from: number, to: number): number => {
    const heard = levels.subarray(Math.max(0, at(from)), Math.max(0, at(to))).filter((v) => v === v);
    return heard.length > 0 ? leq(heard) : NaN;
  };
  const steps = (start: number): { loud: number[]; soft: number[] } => {
    const all = Array.from({ length: 2 * PAIRS }, (_, i) => between(start + i * STEP_SECONDS + SKIP_SECONDS, start + (i + 1) * STEP_SECONDS - frameSeconds));
    return { loud: all.filter((_, i) => i % 2 === 0), soft: all.filter((_, i) => i % 2 === 1) };
  };
  const none = (verdict: StepVerdict): StepTest => ({ verdict, playedDb: STEP_DB, heardDb: null });

  // Speakers and microphones answer up to some tenths of a second late, a Bluetooth one more. The pattern itself says when it began.
  let start = NaN;
  let best = -Infinity;
  const end = levels.length * frameSeconds - 2 * PAIRS * STEP_SECONDS;
  for (let t = frameSeconds; t <= Math.min(end, SILENCE_SECONDS + lateSeconds); t += frameSeconds) {
    const { loud, soft } = steps(t);
    // The silence before counts, or the pattern would fit as well one pair later.
    const contrast = mean(loud) - mean(soft) + 0.5 * (loud[0]! - between(Math.max(0, t - 1), t));
    if (contrast > best) {
      best = contrast;
      start = t;
    }
  }
  if (start !== start) return none('too-soft');

  const { loud, soft } = steps(start);
  const room = between(Math.max(0, start - 1.5), start - frameSeconds);
  if (!(mean(soft) - room >= CLEAR_OF_ROOM_DB)) return none('too-soft');
  if (clippedSamples > 0) return none('overloaded');

  const creep = Array.from({ length: 2 * PAIRS }, (_, i) => {
    const from = start + i * STEP_SECONDS + SKIP_SECONDS;
    const to = start + (i + 1) * STEP_SECONDS - frameSeconds;
    return between(to - PART_SECONDS, to) - between(from, from + PART_SECONDS);
  });
  const loudCreep = mean(creep.filter((_, i) => i % 2 === 0));
  const softCreep = mean(creep.filter((_, i) => i % 2 === 1));
  const heardDb = mean(loud) - mean(soft);
  const towards = (softCreep - loudCreep) / 2;
  const fading = -(softCreep + loudCreep) / 2;
  const verdict: StepVerdict = heardDb < STEP_DB - TOLERANCE_DB || towards > CREEP_DB ? 'squeezed' : heardDb > STEP_DB + TOLERANCE_DB || fading > CREEP_DB ? 'cleaned' : 'true';
  return { verdict, playedDb: STEP_DB, heardDb };
}
