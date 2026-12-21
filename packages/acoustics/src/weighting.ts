/**
 * A-weighting, IEC 61672-1:2013.
 *
 * The standard defines the weighting by an analogue transfer function with
 * four corner frequencies (Annex E, equation E.6):
 *
 *   A(s) = k · s⁴ / ((s + ω1)² (s + ω2) (s + ω3) (s + ω4)²)
 *
 * normalised to 0 dB at 1 kHz. This file turns it into a cascade of three
 * digital second-order sections for an arbitrary sample rate.
 */

/** Corner frequencies in Hz, IEC 61672-1:2013 Annex E (f1..f4). */
export const A_WEIGHTING_CORNERS_HZ = {
  f1: 20.598997,
  f2: 107.65265,
  f3: 737.86223,
  f4: 12194.217,
} as const;

/** Lowest sample rate the design is meant for: the 1 kHz reference must sit well below Nyquist. */
export const MIN_SAMPLE_RATE = 8000;

function analogueMagnitude(f: number): number {
  const { f1, f2, f3, f4 } = A_WEIGHTING_CORNERS_HZ;
  const f2sq = f * f;
  return (
    (f4 * f4 * f2sq * f2sq) /
    ((f2sq + f1 * f1) * Math.sqrt((f2sq + f2 * f2) * (f2sq + f3 * f3)) * (f2sq + f4 * f4))
  );
}

const ANALOGUE_REFERENCE = analogueMagnitude(1000);

/** The exact analogue A-weighting in dB at `frequencyHz`, 0 dB at 1 kHz. */
export function aWeightingDb(frequencyHz: number): number {
  if (!(frequencyHz > 0)) return -Infinity;
  return 20 * Math.log10(analogueMagnitude(frequencyHz) / ANALOGUE_REFERENCE);
}

/** Coefficients of one section, a0 normalised to 1: y = b0 x + b1 x₁ + b2 x₂ − a1 y₁ − a2 y₂. */
export interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function biquadMagnitudeSquared(s: Biquad, omega: number): number {
  const c1 = Math.cos(omega);
  const s1 = Math.sin(omega);
  const c2 = Math.cos(2 * omega);
  const s2 = Math.sin(2 * omega);
  const nr = s.b0 + s.b1 * c1 + s.b2 * c2;
  const ni = -(s.b1 * s1 + s.b2 * s2);
  const dr = 1 + s.a1 * c1 + s.a2 * c2;
  const di = -(s.a1 * s1 + s.a2 * s2);
  return (nr * nr + ni * ni) / (dr * dr + di * di);
}

/**
 * First-order low-pass section g(1 + b z⁻¹)/(1 − a z⁻¹) whose magnitude equals
 * the analogue 1/(1 + s/ω4) at three frequencies: 0, `matchHz` and Nyquist.
 *
 * Why not the bilinear transform here: it maps the whole analogue axis onto
 * 0..Nyquist, so the 12.2 kHz double pole, which sits at more than half of
 * Nyquist for 44.1 and 48 kHz, comes out 0.4 dB wrong at 4 kHz and 0.7 dB
 * wrong at 10 kHz even with pre-warping. Pinning the gain at Nyquist to the
 * analogue value instead of zero removes most of that error.
 */
function matchedLowPass(cornerHz: number, sampleRate: number, matchHz: number): { g: number; a: number; b: number } | null {
  const nyquist = sampleRate / 2;
  const target = (f: number) => 1 / Math.sqrt(1 + (f / cornerHz) * (f / cornerHz));
  const gN = target(nyquist);
  const gM = target(matchHz);
  const cosM = Math.cos((2 * Math.PI * matchHz) / sampleRate);

  const solve = (a: number) => {
    const g = (1 - a + gN * (1 + a)) / 2;
    const b = (1 - a - gN * (1 + a)) / (2 * g);
    return { g, a, b };
  };
  const residual = (a: number) => {
    const { g, b } = solve(a);
    return g * g * (1 + b * b + 2 * b * cosM) - gM * gM * (1 + a * a - 2 * a * cosM);
  };

  let lo = -0.999;
  let hi = 0.999;
  let rLo = residual(lo);
  const rHi = residual(hi);
  if (!(rLo * rHi < 0)) return null;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    const rMid = residual(mid);
    if (rLo * rMid <= 0) {
      hi = mid;
    } else {
      lo = mid;
      rLo = rMid;
    }
  }
  return solve((lo + hi) / 2);
}

/** Bilinear transform of 1/(1 + s/ω) with the corner pre-warped. Fallback for the matched design. */
function bilinearLowPass(cornerHz: number, sampleRate: number): { g: number; a: number; b: number } {
  const k = Math.tan((Math.PI * Math.min(cornerHz, sampleRate * 0.49)) / sampleRate);
  return { g: k / (1 + k), a: (1 - k) / (1 + k), b: 1 };
}

/** Upper end of the range over which the design is optimised and its accuracy stated. */
export const A_WEIGHTING_DESIGN_TOP_HZ = 12500;

function normaliseAt1k(sections: Biquad[], sampleRate: number): void {
  const omegaRef = (2 * Math.PI * 1000) / sampleRate;
  let gainSquared = 1;
  for (const s of sections) gainSquared *= biquadMagnitudeSquared(s, omegaRef);
  const scale = 1 / Math.sqrt(gainSquared);
  const first = sections[0]!;
  first.b0 *= scale;
  first.b1 *= scale;
  first.b2 *= scale;
}

function worstDeviationDb(sections: readonly Biquad[], sampleRate: number): number {
  const top = Math.min(A_WEIGHTING_DESIGN_TOP_HZ, 0.45 * sampleRate);
  let worst = 0;
  for (let f = 20; ; f *= 1.04) {
    const freq = Math.min(f, top);
    const e = Math.abs(cascadeResponseDb(sections, sampleRate, freq) - aWeightingDb(freq));
    if (e > worst) worst = e;
    if (freq >= top) break;
  }
  return worst;
}

/**
 * The three sections for `sampleRate`.
 *
 * The four zeros at s = 0 and the poles at 20.6, 107.7 and 737.9 Hz go through
 * the bilinear transform with each corner pre-warped (warping below 1 kHz is
 * under 0.1 % at 44.1 kHz, so this is exact for practical purposes). The
 * double pole at 12.2 kHz uses `matchedLowPass`; its interior match frequency
 * is the one, searched in steps of 1 % of the sample rate, that gives the
 * smallest worst-case deviation of the whole filter from the analogue curve
 * between 20 Hz and 12.5 kHz. The gain is set so the digital response is
 * exactly 0 dB at 1 kHz.
 */
export function designAWeighting(sampleRate: number): Biquad[] {
  if (!(sampleRate >= MIN_SAMPLE_RATE)) {
    throw new RangeError(`A-weighting needs a sample rate of at least ${MIN_SAMPLE_RATE} Hz, got ${sampleRate}`);
  }
  const { f1, f2, f3, f4 } = A_WEIGHTING_CORNERS_HZ;
  const highPass = (cornerHz: number) => {
    const k = Math.tan((Math.PI * cornerHz) / sampleRate);
    return { g: 1 / (1 + k), p: (1 - k) / (1 + k) };
  };
  const h1 = highPass(f1);
  const h2 = highPass(f2);
  const h3 = highPass(f3);
  const build = (lp: { g: number; a: number; b: number }): Biquad[] => {
    const sections: Biquad[] = [
      { b0: h1.g * h1.g, b1: -2 * h1.g * h1.g, b2: h1.g * h1.g, a1: -2 * h1.p, a2: h1.p * h1.p },
      { b0: h2.g * h3.g, b1: -2 * h2.g * h3.g, b2: h2.g * h3.g, a1: -(h2.p + h3.p), a2: h2.p * h3.p },
      { b0: lp.g * lp.g, b1: 2 * lp.b * lp.g * lp.g, b2: lp.b * lp.b * lp.g * lp.g, a1: -2 * lp.a, a2: lp.a * lp.a },
    ];
    normaliseAt1k(sections, sampleRate);
    return sections;
  };

  let best = build(bilinearLowPass(f4, sampleRate));
  let bestDeviation = worstDeviationDb(best, sampleRate);
  for (let step = 4; step <= 48; step++) {
    const lp = matchedLowPass(f4, sampleRate, (step / 100) * sampleRate);
    if (!lp) continue;
    const candidate = build(lp);
    const deviation = worstDeviationDb(candidate, sampleRate);
    if (deviation < bestDeviation) {
      best = candidate;
      bestDeviation = deviation;
    }
  }
  return best;
}

/**
 * Worst-case deviation in dB of this package's digital filter from the
 * analogue A-weighting curve between 20 Hz and min(12.5 kHz, 0.45 × sample rate).
 */
export function aWeightingDesignErrorDb(sampleRate: number): number {
  return worstDeviationDb(cachedDesign(sampleRate), sampleRate);
}

/** Response in dB of a section cascade at `frequencyHz`. */
export function cascadeResponseDb(sections: readonly Biquad[], sampleRate: number, frequencyHz: number): number {
  const omega = (2 * Math.PI * frequencyHz) / sampleRate;
  let m = 1;
  for (const s of sections) m *= biquadMagnitudeSquared(s, omega);
  return 10 * Math.log10(m);
}

const designCache = new Map<number, Biquad[]>();

function cachedDesign(sampleRate: number): Biquad[] {
  let d = designCache.get(sampleRate);
  if (!d) {
    d = designAWeighting(sampleRate);
    designCache.set(sampleRate, d);
  }
  return d;
}

/** Response in dB of the digital A-weighting filter this package uses at `sampleRate`. */
export function aWeightingFilterResponseDb(sampleRate: number, frequencyHz: number): number {
  return cascadeResponseDb(cachedDesign(sampleRate), sampleRate, frequencyHz);
}

/**
 * Streaming A-weighting filter. State carries over between calls to `process`,
 * so audio can be fed in blocks of any size.
 */
export class AWeightingFilter {
  readonly sampleRate: number;
  readonly sections: readonly Biquad[];
  private readonly state: Float64Array;

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate;
    this.sections = cachedDesign(sampleRate).map((s) => ({ ...s }));
    this.state = new Float64Array(this.sections.length * 2);
  }

  reset(): void {
    this.state.fill(0);
  }

  responseDb(frequencyHz: number): number {
    return cascadeResponseDb(this.sections, this.sampleRate, frequencyHz);
  }

  /** Filters `input` into `output` (allocated if omitted; may be `input` itself). */
  process(input: Float32Array, output: Float32Array = new Float32Array(input.length)): Float32Array {
    const n = input.length;
    const st = this.state;
    // Sections run one after another over the whole block: three tight loops are
    // faster in JS engines than one loop with an inner loop over sections.
    let src: Float32Array = input;
    for (let k = 0; k < this.sections.length; k++) {
      const s = this.sections[k]!;
      const { b0, b1, b2, a1, a2 } = s;
      let z1 = st[2 * k]!;
      let z2 = st[2 * k + 1]!;
      for (let i = 0; i < n; i++) {
        const x = src[i]!;
        const y = b0 * x + z1;
        z1 = b1 * x - a1 * y + z2;
        z2 = b2 * x - a2 * y;
        output[i] = y;
      }
      // Denormal state after long digital silence slows some CPUs to a crawl.
      st[2 * k] = Math.abs(z1) < 1e-30 ? 0 : z1;
      st[2 * k + 1] = Math.abs(z2) < 1e-30 ? 0 : z2;
      src = output;
    }
    return output;
  }
}

/** A-weights a whole buffer with a fresh filter. */
export function aWeight(pcm: Float32Array, sampleRate: number): Float32Array {
  return new AWeightingFilter(sampleRate).process(pcm);
}
