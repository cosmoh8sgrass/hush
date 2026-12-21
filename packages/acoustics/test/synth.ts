/**
 * Synthetic audio signals with known answers, shared by the tests. Simulated
 * level traces and recordings live in src/synthetic.ts.
 */

import { gaussianFrom, seededRandom } from '../src/index.js';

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
