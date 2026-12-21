/**
 * Radix-2 FFT of real input and the Welch power spectrum built on it.
 * Written out here because the package has no runtime dependencies.
 */

export function isPowerOfTwo(n: number): boolean {
  return Number.isInteger(n) && n >= 2 && (n & (n - 1)) === 0;
}

export class RealFFT {
  readonly size: number;
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;
  private readonly reversed: Uint32Array;
  private readonly re: Float64Array;
  private readonly im: Float64Array;

  constructor(size: number) {
    if (!isPowerOfTwo(size)) throw new RangeError(`FFT size must be a power of two, got ${size}`);
    this.size = size;
    const half = size / 2;
    this.cos = new Float64Array(half);
    this.sin = new Float64Array(half);
    for (let i = 0; i < half; i++) {
      const a = (2 * Math.PI * i) / size;
      this.cos[i] = Math.cos(a);
      this.sin[i] = Math.sin(a);
    }
    const bits = Math.log2(size);
    this.reversed = new Uint32Array(size);
    for (let i = 0; i < size; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.reversed[i] = r;
    }
    this.re = new Float64Array(size);
    this.im = new Float64Array(size);
  }

  /**
   * Transforms `size` real samples starting at `offset`, multiplied by `window`
   * if given. Returns views of the internal buffers holding the full complex
   * spectrum X[k] = Σ x[n]·e^(−2πi·kn/N); they are overwritten by the next call.
   */
  forward(input: ArrayLike<number>, offset = 0, window?: ArrayLike<number>): { re: Float64Array; im: Float64Array } {
    const n = this.size;
    const { re, im, reversed, cos, sin } = this;
    if (window) {
      for (let i = 0; i < n; i++) re[reversed[i]!] = (input[offset + i] ?? 0) * window[i]!;
    } else {
      for (let i = 0; i < n; i++) re[reversed[i]!] = input[offset + i] ?? 0;
    }
    im.fill(0);
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1;
      const step = n / len;
      for (let start = 0; start < n; start += len) {
        for (let j = 0, t = 0; j < half; j++, t += step) {
          const wr = cos[t]!;
          const wi = -sin[t]!;
          const a = start + j;
          const b = a + half;
          const xr = re[b]! * wr - im[b]! * wi;
          const xi = re[b]! * wi + im[b]! * wr;
          re[b] = re[a]! - xr;
          im[b] = im[a]! - xi;
          re[a] = re[a]! + xr;
          im[a] = im[a]! + xi;
        }
      }
    }
    return { re, im };
  }
}

/** Periodic Hann window, the right form for overlapped spectral averaging. */
export function hannWindow(size: number): Float64Array {
  const w = new Float64Array(size);
  for (let i = 0; i < size; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
  return w;
}

/**
 * Averaged one-sided power spectrum (Welch's method, Hann window).
 *
 * Scaling: bin values are in mean-square units and sum to the mean square of
 * the signal, for tones and for noise alike. A level is therefore obtained by
 * summing the bins of a band, not by reading a single bin.
 */
export class WelchAccumulator {
  readonly fftSize: number;
  readonly binCount: number;
  private readonly fft: RealFFT;
  private readonly window: Float64Array;
  private readonly scale: number;
  private readonly sum: Float64Array;
  private segments = 0;

  constructor(fftSize: number) {
    this.fftSize = fftSize;
    this.binCount = fftSize / 2 + 1;
    this.fft = new RealFFT(fftSize);
    this.window = hannWindow(fftSize);
    let windowEnergy = 0;
    for (let i = 0; i < fftSize; i++) windowEnergy += this.window[i]! * this.window[i]!;
    this.scale = 1 / (fftSize * windowEnergy);
    this.sum = new Float64Array(this.binCount);
  }

  get segmentCount(): number {
    return this.segments;
  }

  /** Adds one segment of `fftSize` samples starting at `offset`. */
  add(samples: ArrayLike<number>, offset = 0): void {
    const { re, im } = this.fft.forward(samples, offset, this.window);
    const half = this.fftSize / 2;
    const sum = this.sum;
    const s = this.scale;
    sum[0] = sum[0]! + (re[0]! * re[0]! + im[0]! * im[0]!) * s;
    for (let k = 1; k < half; k++) sum[k] = sum[k]! + 2 * (re[k]! * re[k]! + im[k]! * im[k]!) * s;
    sum[half] = sum[half]! + (re[half]! * re[half]! + im[half]! * im[half]!) * s;
    this.segments++;
  }

  /** Mean power per bin over the segments added so far (zeros if none). */
  read(out: Float64Array = new Float64Array(this.binCount)): Float64Array {
    const n = this.segments;
    for (let k = 0; k < this.binCount; k++) out[k] = n > 0 ? this.sum[k]! / n : 0;
    return out;
  }

  reset(): void {
    this.sum.fill(0);
    this.segments = 0;
  }
}

export interface PowerSpectrum {
  /** Mean-square power per bin, bin k centred on k·binHz. */
  power: Float64Array;
  binHz: number;
  fftSize: number;
  sampleRate: number;
  /** How many overlapped segments were averaged. */
  segments: number;
}

export const DEFAULT_FFT_SIZE = 8192;

/**
 * Long-term average power spectrum of a buffer, 50 % overlap. A buffer
 * shorter than one FFT is zero-padded (its power is then underestimated).
 */
export function powerSpectrum(pcm: Float32Array, sampleRate: number, fftSize: number = DEFAULT_FFT_SIZE): PowerSpectrum {
  const acc = new WelchAccumulator(fftSize);
  const hop = fftSize / 2;
  if (pcm.length < fftSize) {
    acc.add(pcm, 0);
  } else {
    for (let start = 0; start + fftSize <= pcm.length; start += hop) acc.add(pcm, start);
  }
  return { power: acc.read(), binHz: sampleRate / fftSize, fftSize, sampleRate, segments: acc.segmentCount };
}
