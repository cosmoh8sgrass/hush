/**
 * Synthetic signals and traces with known answers, shared by the tests and
 * by scripts/accuracy.ts.
 */

import { gaussianFrom, planBlocks, seededRandom, type LevelTrace, type PlanTimeline } from '../src/index.js';

export function sine(frequencyHz: number, amplitude: number, seconds: number, sampleRate: number, phase = 0): Float32Array {
  const out = new Float32Array(Math.round(seconds * sampleRate));
  const w = (2 * Math.PI * frequencyHz) / sampleRate;
  for (let i = 0; i < out.length; i++) out[i] = amplitude * Math.sin(w * i + phase);
  return out;
}

/** Gaussian white noise with the given RMS. */
export function whiteNoise(rms: number, seconds: number, sampleRate: number, seed: number): Float32Array {
  const g = gaussianFrom(seededRandom(seed));
  const out = new Float32Array(Math.round(seconds * sampleRate));
  for (let i = 0; i < out.length; i++) out[i] = rms * g();
  return out;
}

export function add(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(Math.max(a.length, b.length));
  for (let i = 0; i < out.length; i++) out[i] = (a[i] ?? 0) + (b[i] ?? 0);
  return out;
}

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
