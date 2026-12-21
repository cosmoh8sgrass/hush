/**
 * Simulated recordings with known answers.
 *
 * They exist for three things: the tests and the accuracy script, the labelled
 * sample on the meter page, and the end-to-end run that plays a file into a
 * browser's simulated microphone. Nothing here is a measurement, and nothing
 * here describes a real printer: the levels, the thumps and the spectrum are
 * whatever the caller asks for.
 */

import { THIRD_OCTAVE_A_WEIGHTS_DB, THIRD_OCTAVE_CENTRES_HZ } from './bands.js';
import { FAST_FRAME_SECONDS } from './levels.js';
import { planBlocks } from './plan.js';
import { gaussianFrom, seededRandom } from './stats.js';
import type { BandTrace, LevelTrace, PlanTimeline, Recording } from './types.js';

export interface SyntheticTraceOptions {
  plan: PlanTimeline;
  /** Recording time at which the print starts. */
  offsetSeconds: number;
  /** Real over planned duration. */
  stretch: number;
  normalDb: number;
  quietDb: number;
  /** Level before the print starts and after it ends. */
  backgroundDb?: number;
  /** Standard deviation of the noise added to every frame, dB. */
  noiseDb: number;
  /** Correlation time of that noise in seconds (first-order autoregressive). Default 0: independent frames. */
  noiseCorrelationSeconds?: number;
  /** Standard deviation of a level offset drawn once per block, dB: layers differ in what they print. */
  blockSigmaDb?: number;
  frameSeconds?: number;
  /** Recording time after the print ends. */
  tailSeconds?: number;
  /** Stop the recording early: total length in seconds. */
  durationSeconds?: number;
  seed?: number;
  /** A loud event from something else: added in energy terms on top of the trace. */
  burst?: { atSeconds: number; seconds: number; db: number };
  /** Slow change of everything, dB per hour. */
  driftDbPerHour?: number;
  /**
   * Automatic gain control: after each switch the level relaxes back towards
   * `target` with this time constant, as a phone's gain control would do.
   */
  agc?: { targetDb: number; timeConstantSeconds: number };
}

/** A level trace that follows the plan under a known offset and stretch. */
export function syntheticTrace(o: SyntheticTraceOptions): LevelTrace {
  const frameSeconds = o.frameSeconds ?? 1;
  const blocks = planBlocks(o.plan);
  const printEnd = o.offsetSeconds + o.stretch * o.plan.totalSeconds;
  const duration = o.durationSeconds ?? printEnd + (o.tailSeconds ?? 60);
  const n = Math.floor(duration / frameSeconds);
  const levels = new Float32Array(n);
  const g = gaussianFrom(seededRandom(o.seed ?? 1));
  const background = o.backgroundDb ?? o.quietDb - 15;
  const blockOffsets = blocks.map(() => (o.blockSigmaDb ? o.blockSigmaDb * g() : 0));
  const rho = o.noiseCorrelationSeconds ? Math.exp(-frameSeconds / o.noiseCorrelationSeconds) : 0;
  const innovation = Math.sqrt(1 - rho * rho);
  let noise = g();
  let j = 0;
  let gainDb = 0;
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) * frameSeconds;
    const p = (t - o.offsetSeconds) / o.stretch;
    while (j < blocks.length && blocks[j]!.end <= p) j++;
    const block = blocks[j];
    let level = background;
    if (block && p >= block.start) level = (block.quiet ? o.quietDb : o.normalDb) + blockOffsets[j]!;
    if (o.driftDbPerHour) level += (o.driftDbPerHour * t) / 3600;
    if (o.agc) {
      // First-order loop: the gain moves so that the output approaches the target.
      const output = level + gainDb;
      gainDb += ((o.agc.targetDb - output) * frameSeconds) / o.agc.timeConstantSeconds;
      level = output;
    }
    noise = rho * noise + innovation * g();
    level += o.noiseDb * noise;
    if (o.burst && t >= o.burst.atSeconds && t < o.burst.atSeconds + o.burst.seconds) {
      level = 10 * Math.log10(Math.pow(10, level / 10) + Math.pow(10, o.burst.db / 10));
    }
    levels[i] = level;
  }
  return { frameSeconds, levels };
}

/** `processor` of a recording that did not come from a microphone but from `syntheticRecording`. */
export const SYNTHETIC_PROCESSOR = 'synthetic';

export interface SyntheticRecordingOptions extends Omit<SyntheticTraceOptions, 'frameSeconds'> {
  /** Thumps per minute added inside the blocks of each condition. Default: none. */
  thumpsPerMinute?: { normal: number; quiet: number };
  /** Height of a thump above the level around it, dB. Default 9. */
  thumpRiseDb?: number;
  /**
   * How much more than the overall difference the quiet blocks lose around
   * 2 kHz, dB. 0 gives the same drop in every band.
   */
  highBandExtraDb?: number;
  /** ISO 8601. Default: the first second of 2000, which no real recording carries. */
  startedAt?: string;
  note?: string;
}

/** Unweighted band shape with an A-weighted sum of 0 dB, so `level + shape` is a spectrum whose A-weighted total is `level`. */
function normalisedShape(shape: (hz: number) => number): Float64Array {
  const out = Float64Array.from(THIRD_OCTAVE_CENTRES_HZ, shape);
  let sum = 0;
  for (let b = 0; b < out.length; b++) sum += Math.pow(10, (out[b]! + THIRD_OCTAVE_A_WEIGHTS_DB[b]!) / 10);
  const total = 10 * Math.log10(sum);
  for (let b = 0; b < out.length; b++) out[b] = out[b]! - total;
  return out;
}

/**
 * A whole simulated recording in the capture format: fast level frames,
 * thumps, and a third-octave spectrum per second. Its `processor` is
 * `'synthetic'`, so whatever shows it can tell it from a measurement.
 */
export function syntheticRecording(o: SyntheticRecordingOptions): Recording {
  const frameSeconds = FAST_FRAME_SECONDS;
  const trace = syntheticTrace({ ...o, frameSeconds });
  const levels = trace.levels;
  const blocks = planBlocks(o.plan);
  // A second stream, so that asking for thumps or bands does not change the level trace of the same seed.
  const random = seededRandom((o.seed ?? 1) + 7919);
  const g = gaussianFrom(random);
  const conditionAt = (t: number): 'normal' | 'quiet' | 'idle' => {
    const p = (t - o.offsetSeconds) / o.stretch;
    for (const block of blocks) if (p >= block.start && p < block.end) return block.quiet ? 'quiet' : 'normal';
    return 'idle';
  };

  if (o.thumpsPerMinute) {
    const rise = o.thumpRiseDb ?? 9;
    for (let i = 0; i + 1 < levels.length; i++) {
      const condition = conditionAt((i + 0.5) * frameSeconds);
      if (condition === 'idle') continue;
      if (random() < (o.thumpsPerMinute[condition] / 60) * frameSeconds) {
        levels[i] = levels[i]! + rise;
        // The ring of the thump, so it is not a one-frame spike that no real clunk is.
        levels[i + 1] = levels[i + 1]! + rise / 2;
        i++;
      }
    }
  }

  const extra = o.highBandExtraDb ?? 0;
  const hump = (hz: number) => -1.2 * Math.pow(Math.log2(hz / 800), 2);
  const shapes = {
    normal: normalisedShape(hump),
    quiet: normalisedShape((hz) => hump(hz) - extra * Math.exp(-0.5 * Math.pow(Math.log2(hz / 2000), 2))),
    idle: normalisedShape((hz) => -4 * Math.log2(hz / 50)),
  };
  const framesPerSecond = Math.round(1 / frameSeconds);
  const seconds = Math.floor(levels.length / framesPerSecond);
  const bandCount = THIRD_OCTAVE_CENTRES_HZ.length;
  const bandLevels = new Float32Array(seconds * bandCount);
  for (let s = 0; s < seconds; s++) {
    let energy = 0;
    for (let i = s * framesPerSecond; i < (s + 1) * framesPerSecond; i++) energy += Math.pow(10, levels[i]! / 10);
    const secondDb = 10 * Math.log10(energy / framesPerSecond);
    const shape = shapes[conditionAt(s + 0.5)];
    for (let b = 0; b < bandCount; b++) bandLevels[s * bandCount + b] = secondDb + shape[b]! + 0.7 * g();
  }
  const bands: BandTrace = { frameSeconds: 1, centresHz: [...THIRD_OCTAVE_CENTRES_HZ], levels: bandLevels };

  let peakDb = -Infinity;
  for (let i = 0; i < levels.length; i++) if (levels[i]! > peakDb) peakDb = levels[i]!;
  // A simulation has no microphone processing; saying so keeps the analysis from warning about a gain control that cannot exist.
  const processing = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
  return {
    format: 'hush-recording',
    version: 1,
    startedAt: o.startedAt ?? '2000-01-01T00:00:00.000Z',
    sampleRate: 48000,
    durationSeconds: levels.length * frameSeconds,
    requested: processing,
    granted: processing,
    agcActive: false,
    noiseSuppressionActive: false,
    echoCancellationActive: false,
    processor: SYNTHETIC_PROCESSOR,
    clippedSeconds: [],
    clippedSamples: 0,
    // What a sine of the loudest frame's level would peak at; a level trace has no samples to take a peak from.
    peak: Math.min(1, Math.pow(10, peakDb / 20)),
    gaps: [],
    frameSeconds,
    levels,
    bands,
    note: o.note ?? 'Simulated recording. Not a printer.',
    plan: o.plan,
  };
}

export interface PlanNoiseOptions {
  plan: PlanTimeline;
  sampleRate: number;
  /** Seconds of idle noise before the print starts. */
  leadSeconds: number;
  /** Real over planned duration. */
  stretch: number;
  /** Seconds of idle noise after the print ends. */
  tailSeconds: number;
  /** RMS of the noise in each condition, 1 = full scale. */
  normalRms: number;
  quietRms: number;
  idleRms: number;
  seed?: number;
}

/**
 * White noise that follows a plan, one second of samples at a time: loud in
 * normal blocks, softer in quiet ones, faint before and after. Written to a
 * sound file it stands in for a printer in front of a microphone.
 *
 * Every block of one condition has exactly the same RMS, so the difference
 * the meter should report is `20·log10(normalRms / quietRms)`.
 */
export function* planNoise(o: PlanNoiseOptions): Generator<Float32Array, void, void> {
  const blocks = planBlocks(o.plan);
  const g = gaussianFrom(seededRandom(o.seed ?? 1));
  const total = Math.round((o.leadSeconds + o.stretch * o.plan.totalSeconds + o.tailSeconds) * o.sampleRate);
  let j = 0;
  for (let start = 0; start < total; start += o.sampleRate) {
    const chunk = new Float32Array(Math.min(o.sampleRate, total - start));
    for (let i = 0; i < chunk.length; i++) {
      const p = ((start + i) / o.sampleRate - o.leadSeconds) / o.stretch;
      while (j < blocks.length && blocks[j]!.end <= p) j++;
      const block = blocks[j];
      const rms = block && p >= block.start ? (block.quiet ? o.quietRms : o.normalRms) : o.idleRms;
      chunk[i] = rms * g();
    }
    yield chunk;
  }
}
