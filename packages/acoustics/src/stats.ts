/**
 * The small amount of statistics the A/B estimate needs: robust location and
 * spread, and Student's t for confidence intervals on a handful of samples.
 */

export function mean(values: ArrayLike<number>): number {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (v !== v) continue;
    sum += v;
    n++;
  }
  return n > 0 ? sum / n : NaN;
}

/** Sample standard deviation (n − 1). NaN for fewer than two values. */
export function standardDeviation(values: ArrayLike<number>): number {
  const m = mean(values);
  let sum = 0;
  let n = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (v !== v) continue;
    sum += (v - m) * (v - m);
    n++;
  }
  return n > 1 ? Math.sqrt(sum / (n - 1)) : NaN;
}

export function median(values: ArrayLike<number>): number {
  const finite: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (v === v) finite.push(v);
  }
  if (finite.length === 0) return NaN;
  finite.sort((a, b) => a - b);
  const mid = finite.length >> 1;
  return finite.length % 2 === 1 ? finite[mid]! : (finite[mid - 1]! + finite[mid]!) / 2;
}

/** Scales a median absolute deviation to the standard deviation of a normal distribution. */
export const MAD_TO_SIGMA = 1.4826;

/** Robust standard deviation: 1.4826 × median(|x − median(x)|). */
export function robustSigma(values: ArrayLike<number>): number {
  const m = median(values);
  if (m !== m) return NaN;
  const deviations: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (v === v) deviations.push(Math.abs(v - m));
  }
  return MAD_TO_SIGMA * median(deviations);
}

function logGamma(x: number): number {
  // Lanczos approximation, g = 7, nine coefficients: accurate to about 1e-15 for x > 0.
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
    12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  const y = x - 1;
  let a = c[0]!;
  const t = y + 7.5;
  for (let i = 1; i < 9; i++) a += c[i]! / (y + i);
  return 0.5 * Math.log(2 * Math.PI) + (y + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Regularised incomplete beta function I_x(a, b), by Lentz's continued fraction. */
function incompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  // The fraction converges quickly only on one side of the mean of the distribution.
  if (x > (a + 1) / (a + b + 2)) return 1 - incompleteBeta(1 - x, b, a);
  const tiny = 1e-300;
  let f = 1;
  let c = 1;
  let d = 1 - ((a + b) * x) / (a + 1);
  if (Math.abs(d) < tiny) d = tiny;
  d = 1 / d;
  f = d;
  for (let m = 1; m <= 300; m++) {
    const m2 = 2 * m;
    let num = (m * (b - m) * x) / ((a + m2 - 1) * (a + m2));
    d = 1 + num * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + num / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    f *= d * c;
    num = (-(a + m) * (a + b + m) * x) / ((a + m2) * (a + m2 + 1));
    d = 1 + num * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + num / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const delta = d * c;
    f *= delta;
    if (Math.abs(delta - 1) < 1e-14) break;
  }
  return (front * f) / a;
}

/** Cumulative distribution of Student's t with `df` degrees of freedom. */
export function studentTCdf(t: number, df: number): number {
  const x = df / (df + t * t);
  const tail = 0.5 * incompleteBeta(x, df / 2, 0.5);
  return t >= 0 ? 1 - tail : tail;
}

/** Quantile of Student's t: the value below which a fraction `p` of the distribution lies. */
export function studentTQuantile(p: number, df: number): number {
  if (!(p > 0 && p < 1) || !(df > 0)) return NaN;
  if (p === 0.5) return 0;
  if (p < 0.5) return -studentTQuantile(1 - p, df);
  let lo = 0;
  let hi = 2;
  while (studentTCdf(hi, df) < p && hi < 1e12) hi *= 2;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (studentTCdf(mid, df) < p) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-12 * Math.max(1, hi)) break;
  }
  return (lo + hi) / 2;
}

export interface MeanInterval {
  /** Number of independent samples the interval is based on. */
  n: number;
  mean: number;
  standardDeviation: number;
  standardError: number;
  /** Two-sided 95 % confidence interval for the mean, Student's t with n − 1 degrees of freedom. */
  ci95: [number, number];
}

/**
 * Mean and 95 % interval of `values`, with the number of independent samples
 * given separately for the case where the values are not independent of each other.
 */
export function meanInterval(values: ArrayLike<number>, independentCount: number = values.length): MeanInterval {
  const m = mean(values);
  const sd = standardDeviation(values);
  const n = independentCount;
  if (!(n >= 2) || sd !== sd) {
    return { n, mean: m, standardDeviation: sd, standardError: NaN, ci95: [NaN, NaN] };
  }
  const se = sd / Math.sqrt(n);
  const t = studentTQuantile(0.975, n - 1);
  return { n, mean: m, standardDeviation: sd, standardError: se, ci95: [m - t * se, m + t * se] };
}

/**
 * How well the difference between the means of two samples is known, when their variances need not
 * be equal: Welch's t with the Welch–Satterthwaite degrees of freedom. Half the width of the 95 % interval.
 */
export function welchInterval(a: ArrayLike<number>, b: ArrayLike<number>): { standardError: number; halfWidth: number } {
  const va = Math.pow(standardDeviation(a), 2) / a.length;
  const vb = Math.pow(standardDeviation(b), 2) / b.length;
  const standardError = Math.sqrt(va + vb);
  const df = standardError > 0 ? Math.pow(va + vb, 2) / (Math.pow(va, 2) / (a.length - 1) + Math.pow(vb, 2) / (b.length - 1)) : a.length + b.length - 2;
  return { standardError, halfWidth: studentTQuantile(0.975, Math.max(1, df)) * standardError };
}

/** Deterministic pseudo-random numbers (mulberry32), for synthetic signals and test plans. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal deviates from a uniform generator (Box–Muller). */
export function gaussianFrom(random: () => number): () => number {
  let spare: number | null = null;
  return () => {
    if (spare !== null) {
      const s = spare;
      spare = null;
      return s;
    }
    let u = 0;
    while (u <= 1e-12) u = random();
    const r = Math.sqrt(-2 * Math.log(u));
    const a = 2 * Math.PI * random();
    spare = r * Math.sin(a);
    return r * Math.cos(a);
  };
}
