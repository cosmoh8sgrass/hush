/**
 * What kind of sound it was: steady, from movement, or knocks.
 *
 * An owner who knows which of the three is left knows which setting to turn next. The split is
 * made from how the sound behaves in time, because that is what a phone can tell:
 *
 *  - Steady: what is there in every second, band by band. Fans are, and so is the room.
 *  - Knocks: what rises and is gone again within half a second. Z-hops and tool changes do.
 *  - Movement: the rest. Motors, belts and the panels they shake start, stop and change pitch.
 *
 * Steady sound is an upper limit for the fans: a motor that never pauses in the whole recording
 * is steady too. What else it cannot tell apart is listed in the README.
 */

import type { ABResult } from './ab.js';
import { THIRD_OCTAVE_A_WEIGHTS_DB, thirdOctaveEdgesHz } from './bands.js';
import { flagOutliers, toAnalysisSeries, traceImpulses } from './frames.js';
import { MAX_IMPULSE_FRAME_SECONDS } from './impulses.js';
import { median } from './stats.js';
import type { Impulse, LevelTrace } from './types.js';

export type SoundKind = 'steady' | 'movement' | 'knocks';

export interface ToneRange {
  /** Share of the seconds in which a tone stood out, 0 to 1. */
  share: number;
  /** Eight in ten of those tones were between these, Hz. */
  fromHz: number;
  toHz: number;
  /** One pitch nearly all the time. A fan's hum is, and so is a motor that keeps one speed. */
  fixed: boolean;
}

export interface KindSplit {
  /** Seconds the split was made from. */
  seconds: number;
  /** Mean level of those seconds, dBFS(A). */
  leqDb: number;
  /** Share of the sound energy, A-weighted. Together 1. */
  shares: Record<SoundKind, number>;
  /** Null when a tone stood out in less than a tenth of the seconds, or the trace has no tones. */
  tone: ToneRange | null;
}

/** The part of the seconds that a steady sound may stay hidden under something louder: all but one in twenty. */
const QUIETEST_SHARE = 0.05;
/** Fewer seconds than this have no quietest twentieth worth the name. */
export const MIN_KIND_SECONDS = 60;
/** How long a knock rings at most. */
const KNOCK_SECONDS = 0.5;
const MIN_TONE_SHARE = 0.1;
/** A tone within this of the usual one, up or down, has the same pitch. */
const SAME_PITCH = 0.03;
const FIXED_SHARE = 0.8;

const power = (db: number): number => Math.pow(10, db / 10);

/**
 * Even a perfectly steady noise scatters from second to second, the more the narrower the band,
 * so its quietest twentieth lies below its mean. This is that quantile as a share of the mean:
 * Wilson and Hilferty's approximation of the gamma distribution, for one second of a band.
 */
function quietestOfSteady(band: number): number {
  const [lo, hi] = thirdOctaveEdgesHz(band);
  const v = 1 / (9 * (hi - lo));
  return Math.pow(1 - v - 1.645 * Math.sqrt(v), 3);
}

/**
 * Splits the sound of the seconds `include` selects (all by default; `t` is the middle of the
 * second). Three seconds or more far above the minute around them are left out, as something
 * other than the printer; single loud seconds stay, because knocks make them. Null without band
 * levels, without fast frames, or with less than a minute to look at.
 */
export function soundKinds(trace: LevelTrace, include: (t: number) => boolean = () => true): KindSplit | null {
  const { bands, tones, frameSeconds, levels } = trace;
  const impulses = traceImpulses(trace);
  if (!bands || !impulses || frameSeconds > MAX_IMPULSE_FRAME_SECONDS) return null;
  const series = toAnalysisSeries(trace);
  const { dt, values } = series;
  const { sustained } = flagOutliers(series);
  const width = bands.centresHz.length;
  const rows = Math.floor(bands.levels.length / width);
  const used: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const row = Math.floor(((i + 0.5) * dt) / bands.frameSeconds);
    if (values[i] === values[i] && !sustained[i] && row < rows && include((i + 0.5) * dt)) used.push(i);
  }
  if (used.length * dt < MIN_KIND_SECONDS) return null;

  let steady = 0;
  let all = 0;
  for (let b = 0; b < width; b++) {
    const inBand = used.map((i) => bands.levels[width * Math.floor(((i + 0.5) * dt) / bands.frameSeconds) + b]!).filter((v) => v === v);
    if (inBand.length < used.length / 2) continue;
    const weight = power(THIRD_OCTAVE_A_WEIGHTS_DB[b] ?? 0);
    const mean = inBand.reduce((sum, v) => sum + power(v), 0) / inBand.length;
    inBand.sort((x, y) => x - y);
    const quietest = power(inBand[Math.floor(QUIETEST_SHARE * inBand.length)]!) / quietestOfSteady(b);
    all += weight * mean;
    steady += weight * Math.min(mean, quietest);
  }
  if (!(all > 0)) return null;

  const energy = used.reduce((sum, i) => sum + power(values[i]!), 0) * dt;
  const chosen = new Set(used);
  const knocks = Math.min(1, impulses.filter((k) => chosen.has(Math.floor(k.timeSeconds / dt))).reduce((sum, k) => sum + knockEnergy(levels, frameSeconds, k), 0) / energy);
  const steadyShare = Math.min(1 - knocks, steady / all);
  return {
    seconds: used.length * dt,
    leqDb: 10 * Math.log10(energy / (used.length * dt)),
    shares: { steady: steadyShare, movement: 1 - knocks - steadyShare, knocks },
    tone: tones ? toneRange(used.map((i) => tones.frequencyHz[Math.floor(((i + 0.5) * dt) / tones.frameSeconds)] ?? NaN)) : null,
  };
}

/** The split of the normal and of the quiet seconds that an A/B result was worked out from. Null when either cannot be split. */
export function kindsOfConditions(trace: LevelTrace, result: ABResult): { normal: KindSplit; quiet: KindSplit } | null {
  const guard = result.settings.guardSeconds;
  const within = (wanted: boolean) => (t: number): boolean =>
    result.blocks.some((b) => b.used && b.quiet === wanted && t >= b.startSeconds + guard && t < b.endSeconds - guard);
  const normal = soundKinds(trace, within(false));
  const quiet = soundKinds(trace, within(true));
  return normal && quiet ? { normal, quiet } : null;
}

/** The energy of a knock above the sound it stands on. */
function knockEnergy(levels: Float32Array, frameSeconds: number, knock: Impulse): number {
  const under = power(knock.peakDb - knock.riseDb);
  const from = Math.round(knock.timeSeconds / frameSeconds);
  let energy = 0;
  for (let i = from; i < Math.min(levels.length, from + Math.round(KNOCK_SECONDS / frameSeconds)); i++) {
    const above = power(levels[i]!) - under;
    if (!(above > 0)) break;
    energy += above * frameSeconds;
  }
  return energy;
}

function toneRange(perSecond: readonly number[]): ToneRange | null {
  const heard = perSecond.filter((hz) => hz === hz).sort((a, b) => a - b);
  const share = heard.length / Math.max(1, perSecond.length);
  if (share < MIN_TONE_SHARE) return null;
  const usual = median(heard);
  const same = heard.filter((hz) => Math.abs(hz / usual - 1) <= SAME_PITCH).length;
  return {
    share,
    fromHz: heard[Math.floor(0.1 * (heard.length - 1))]!,
    toHz: heard[Math.ceil(0.9 * (heard.length - 1))]!,
    fixed: same / perSecond.length >= FIXED_SHARE,
  };
}

/** Full motor steps per millimetre of belt on a U1: 200 steps a turn, 40 mm a turn (docs/WHY-QUIETER.md, section 1). */
const STEPS_PER_MM = 5;

/**
 * The speeds at which the U1's X and Y motors make full steps at this rate: along X or Y both
 * motors run at the speed of the head, on a diagonal one runs √2 times as fast.
 */
export function speedsOfTone(fromHz: number, toHz: number): [number, number] {
  return [fromHz / (STEPS_PER_MM * Math.SQRT2), toHz / STEPS_PER_MM];
}
