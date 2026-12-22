/**
 * A whole night, read the next morning: how loud each minute was, the moments that stood out, and
 * what the print was doing then.
 *
 * Every level here is given above the night's own quiet: the level that the quietest tenth of the
 * minutes stayed under. That is a difference between two levels of one phone in one place, which
 * a phone can measure. The level itself is not (see "What the numbers mean" in the README).
 */

import { DEFAULT_STRETCH_RANGE } from './ab.js';
import { clockFromMarks } from './clock.js';
import { toAnalysisSeries } from './frames.js';
import { detectImpulses } from './impulses.js';
import { leq, percentileLevel } from './levels.js';
import { clockError, planPlace, type PlanPlace } from './progress.js';
import { median } from './stats.js';
import type { Impulse, LevelTrace, PlanTimeline } from './types.js';

/** The owner is still in the room at the start, and picks the phone up at the end. */
export const NIGHT_HEAD_SECONDS = 60;
export const NIGHT_TAIL_SECONDS = 30;
const MINUTE = 60;
/** A moment must stand this far above the five minutes around it: a loud printer is a level, not a moment. */
const STANDS_OUT_DB = 6;
const AROUND_SECONDS = 300;
/** Sounds closer together than this are one moment: a door is opened and closed. */
const SAME_MOMENT_SECONDS = 30;
/** Within a moment, silences up to this long do not end it. */
const PAUSE_SECONDS = 3;
const MAX_MOMENTS = 8;
/** A hand is heard this long before and after the phone feels it. */
const HAND_SECONDS = 3;

export interface NightMinute {
  /** Seconds from the start of the recording. */
  start: number;
  /** Mean level of the minute above the night's quiet, dB. NaN when under half of it was heard. */
  aboveQuietDb: number;
  /** Loudest eighth of a second of the minute above the night's quiet, dB. */
  peakAboveQuietDb: number;
  knocks: number;
}

/** What a moment sounded like. A tone carries its pitch in Hz. */
export type MomentSound = { kind: 'knock' } | { kind: 'tone'; hz: number } | { kind: 'noise' };

export interface Moment {
  /** Loudest second, seconds from the start of the recording. */
  at: number;
  start: number;
  end: number;
  /** The loudest second above the night's quiet, dB. */
  aboveQuietDb: number;
  /** The loudest second above the five minutes around it, dB. */
  standsOutDb: number;
  /** Null when the trace has no tones to tell by. */
  sound: MomentSound | null;
  /** What the print was doing. Null without a plan and a mark. */
  place: PlanPlace | null;
}

export interface NightPart {
  /** A level of the plan, "heating" before the first layer, "over" after the print. */
  name: string;
  minutes: number;
  /** Mean level above the night's quiet, dB. */
  aboveQuietDb: number;
}

export interface NightSummary {
  minutes: NightMinute[];
  /** The night's quiet: the level a tenth of the minutes stayed under, dBFS(A). NaN when nothing was heard. */
  quietDb: number;
  /** Half of the minutes were below this, dB above the night's quiet. */
  medianAboveQuietDb: number;
  /** Loudest first. */
  moments: Moment[];
  knocks: Impulse[];
  /** Further moments that were left out, because the phone itself was being moved then. */
  handled: number;
  /** Seconds in which the phone listened. */
  listenedSeconds: number;
  missingSeconds: number;
  /** How loud each part of the print was. Null without a plan and a mark. Different layers print different things, so this is not a comparison of levels. */
  parts: NightPart[] | null;
  /** The first and last seconds left out: the owner putting the phone down and picking it up. */
  range: [number, number];
}

export function summariseNight(trace: LevelTrace, plan?: PlanTimeline): NightSummary {
  const { frameSeconds, levels } = trace;
  const total = levels.length * frameSeconds;
  const range: [number, number] = [Math.min(NIGHT_HEAD_SECONDS, total / 4), total - Math.min(NIGHT_TAIL_SECONDS, total / 4)];
  const [from, to] = range;
  const inside = levels.slice();
  for (let i = 0; i < inside.length; i++) if (i * frameSeconds < from || i * frameSeconds >= to) inside[i] = NaN;
  const knocks = (trace.impulses ?? detectImpulses(levels, frameSeconds)).filter((k) => k.timeSeconds >= from && k.timeSeconds < to);

  const perMinute = Math.round(MINUTE / frameSeconds);
  const minutes: { start: number; levelDb: number; peakDb: number; knocks: number }[] = [];
  for (let at = 0; at < inside.length; at += perMinute) {
    const part = inside.subarray(at, Math.min(inside.length, at + perMinute));
    let heard = 0;
    let peakDb = NaN;
    for (const v of part) {
      if (v !== v) continue;
      heard++;
      if (!(v <= peakDb)) peakDb = v;
    }
    minutes.push({ start: at * frameSeconds, levelDb: heard >= part.length / 2 ? leq(part) : NaN, peakDb, knocks: 0 });
  }
  for (const k of knocks) minutes[Math.floor(k.timeSeconds / MINUTE)]!.knocks++;

  const known = minutes.map((m) => m.levelDb).filter((v) => v === v);
  // A log of a few minutes has no quietest tenth to speak of; its quietest minute is the nearest thing.
  const quietDb = known.length > 0 ? percentileLevel(known, 90) : NaN;

  const marks = trace.sync ?? [];
  const clock = plan && marks.length > 0 ? clockFromMarks(marks, DEFAULT_STRETCH_RANGE) : null;
  const placeAt = (at: number): PlanPlace | null =>
    plan && clock ? planPlace(plan, clock.planAt(at), clockError(Math.min(...marks.map((m) => Math.abs(m.recordingSeconds - at))))) : null;

  const found = findMoments(trace, inside, quietDb, knocks, placeAt);
  let missing = 0;
  for (const v of levels) if (v !== v) missing++;
  return {
    minutes: minutes.map((m) => ({ start: m.start, aboveQuietDb: m.levelDb - quietDb, peakAboveQuietDb: m.peakDb - quietDb, knocks: m.knocks })),
    quietDb,
    medianAboveQuietDb: known.length > 0 ? percentileLevel(known, 50) - quietDb : NaN,
    ...found,
    knocks,
    listenedSeconds: total - missing * frameSeconds,
    missingSeconds: missing * frameSeconds,
    parts: clock ? partsOfPrint(minutes, quietDb, placeAt) : null,
    range,
  };
}

/** Mean level per part of the print, from the minutes that can only belong to one. */
function partsOfPrint(minutes: readonly { start: number; levelDb: number }[], quietDb: number, placeAt: (at: number) => PlanPlace | null): NightPart[] {
  const levels = new Map<string, number[]>();
  for (const m of minutes) {
    const place = placeAt(m.start + MINUTE / 2);
    const name = !place ? null : place.state === 'printing' ? place.level : place.state;
    if (name === null || m.levelDb !== m.levelDb) continue;
    levels.set(name, [...(levels.get(name) ?? []), m.levelDb]);
  }
  return [...levels].map(([name, known]) => ({ name, minutes: known.length, aboveQuietDb: leq(known) - quietDb }));
}

function findMoments(trace: LevelTrace, levels: Float32Array, quietDb: number, knocks: readonly Impulse[], placeAt: (at: number) => PlanPlace | null): { moments: Moment[]; handled: number } {
  const { dt, values } = toAnalysisSeries({ frameSeconds: trace.frameSeconds, levels });
  const around = medianAround(values, Math.round(AROUND_SECONDS / 2 / dt));
  const loud: number[] = [];
  for (let i = 0; i < values.length; i++) if (values[i]! - around[i]! >= STANDS_OUT_DB) loud.push(i);
  loud.sort((a, b) => values[b]! - values[a]!);

  const moments: Moment[] = [];
  const handled: [number, number][] = [];
  const near = ([from, to]: [number, number], at: number): boolean => at >= from - SAME_MOMENT_SECONDS && at <= to + SAME_MOMENT_SECONDS;
  for (const peak of loud) {
    if (moments.length >= MAX_MOMENTS) break;
    const at = peak * dt;
    if (moments.some((m) => near([m.start, m.end], at)) || handled.some((h) => near(h, at))) continue;
    // Half of the rise, in dB, is still part of the sound; below that it has gone back into the night.
    const edge = around[peak]! + (values[peak]! - around[peak]!) / 2;
    const reach = (step: number): number => {
      let last = peak;
      for (let i = peak + step; i >= 0 && i < values.length && Math.abs(i - last) * dt <= PAUSE_SECONDS; i += step) if (values[i]! >= edge) last = i;
      return last;
    };
    const start = reach(-1) * dt;
    const end = (reach(1) + 1) * dt;
    // A hand on the phone is the loudest thing in most nights, and no news to its owner.
    if (trace.moves?.some((m) => m.atSeconds - HAND_SECONDS < end && m.atSeconds + m.seconds + HAND_SECONDS > start)) {
      handled.push([start, end]);
      continue;
    }
    moments.push({ at, start, end, aboveQuietDb: values[peak]! - quietDb, standsOutDb: values[peak]! - around[peak]!, sound: soundOf(trace, start, end, knocks), place: placeAt(at) });
  }
  return { moments, handled: handled.length };
}

/** A knock is over within a second or two. A tone must stand out in most of the moment. */
const KNOCK_MOMENT_SECONDS = 2;
const TONE_SHARE = 0.6;

function soundOf({ tones }: LevelTrace, start: number, end: number, knocks: readonly Impulse[]): MomentSound | null {
  if (end - start <= KNOCK_MOMENT_SECONDS && knocks.some((k) => k.timeSeconds >= start && k.timeSeconds < end)) return { kind: 'knock' };
  if (!tones) return null;
  const pitches = Array.from(tones.frequencyHz.subarray(Math.floor(start / tones.frameSeconds), Math.ceil(end / tones.frameSeconds)));
  const heard = pitches.filter((hz) => hz === hz);
  return heard.length >= TONE_SHARE * pitches.length && heard.length > 0 ? { kind: 'tone', hz: median(heard) } : { kind: 'noise' };
}

/** Median of the values within `reach` frames either side, worked out every few frames: five minutes do not change in a second. */
function medianAround(values: Float64Array, reach: number): Float64Array {
  const out = new Float64Array(values.length).fill(NaN);
  const step = Math.max(1, Math.round(reach / 15));
  for (let i = 0; i < values.length; i += step) {
    const window: number[] = [];
    for (let j = Math.max(0, i - reach); j <= Math.min(values.length - 1, i + reach); j++) if (values[j] === values[j]) window.push(values[j]!);
    window.sort((a, b) => a - b);
    out.fill(window.length > 0 ? window[window.length >> 1]! : NaN, i, i + step);
  }
  return out;
}
