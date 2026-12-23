/**
 * A result small enough to paste into a forum post, and readable again.
 *
 * Hush has no server, so readings reach the project as text that owners post.
 * `shareResult` picks the figures worth collecting, `encodeResult` packs them
 * into about 110 characters, and `decodeResult` finds that code in any text
 * and reads it back. No audio and no level trace are in it.
 *
 * Text form: `hr1~` followed by base64url of a fixed binary layout that ends
 * in a CRC-16, so a code that lost a character in transit is refused instead
 * of being read as different numbers.
 */

import type { ABReason, ABResult } from './ab.js';
import { base64ToBytes, bytesToBase64 } from './base64.js';
import type { CompareReason, ComparisonResult } from './compare.js';
import type { ConditionStats } from './frames.js';
import { planBlocks } from './plan.js';
import type { PlanTimeline, Recording } from './types.js';
import { measuredFigure, type Blocker, type Trust, type Verdict } from './verdict.js';

export type SharedReason = ABReason | CompareReason | Blocker;
export type ProcessingState = 'off' | 'on' | 'unknown';

/** Levels and counts of one condition. */
export interface SharedCondition {
  /** LAeq, dBFS(A): relative to the phone's full scale, not a sound pressure level. */
  leqDb: number;
  /** Blocks (A/B) or half-minute stretches (two recordings) the level comes from. */
  blocks: number;
  /** Null when the recording could not show thumps. */
  thumpsPerMinute: number | null;
}

export interface SharedResult {
  kind: 'ab' | 'two-recordings';
  trust: Trust;
  status: 'ok' | 'not-aligned' | 'too-short';
  reasons: SharedReason[];
  /**
   * Quiet minus normal, dB, with its 95 % interval. Null when nothing was
   * measured. It is present even when `trust` is 'none', so that a collection
   * of results can show what weak recordings looked like; such a figure must
   * not be quoted as a finding.
   */
  difference: { db: number; ci95: [number, number] } | null;
  /** Independent block pairs behind the interval (A/B). 0 for two recordings. */
  pairs: number;
  normal: SharedCondition | null;
  quiet: SharedCondition | null;
  /** Length of the recording, or of both recordings together, seconds. */
  durationSeconds: number;
  /** Seconds in which the phone was not listening. */
  missingSeconds: number;
  /** Seconds that held clipped samples. */
  clippedSeconds: number;
  /** Room level with the printer idle, dBFS(A), if one was available. */
  backgroundDb: number | null;
  /** Where the plan was found in the recording (A/B). */
  /** `ratio` is how far the plan's pattern stood out in the sound; null when the owner marked the times. */
  alignment: { offsetSeconds: number; stretch: number; ratio: number | null } | null;
  capture: {
    /** 'not-microphone': a simulated or otherwise constructed recording. */
    source: 'worklet' | 'script-processor' | 'not-microphone';
    agc: ProcessingState;
    noiseSuppression: ProcessingState;
    echoCancellation: ProcessingState;
    sampleRate: number;
    platform: 'android' | 'ios' | 'other';
  };
  /** The plan the print followed (A/B). `byHand`: the owner switched the printer during one print, instead of the file. */
  plan: { blocks: number; seconds: number; quietLevel: string; byHand: boolean } | null;
  /**
   * Quiet minus normal per third-octave band, in the order of
   * `THIRD_OCTAVE_CENTRES_HZ`, dB. A null entry is a band with no data. Null
   * when the recording carried no spectrum.
   */
  bandsDb: (number | null)[] | null;
  /** Version of Hush that produced the result, "major.minor.patch". */
  hushVersion: string;
}

export interface ShareInput {
  result: ABResult | ComparisonResult;
  verdict: Verdict;
  /** One recording for an A/B result; the normal one, then the quiet one, for a comparison. */
  recordings: readonly Recording[];
  hushVersion: string;
  /** The plan of an A/B result. Default: the plan stored in the recording. */
  plan?: PlanTimeline;
}

function processingState(values: readonly (boolean | 'unknown')[]): ProcessingState {
  if (values.includes(true)) return 'on';
  return values.every((v) => v === false) ? 'off' : 'unknown';
}

function platformOf(userAgents: readonly (string | undefined)[]): SharedResult['capture']['platform'] {
  const text = userAgents.join(' ');
  if (/Android/i.test(text)) return 'android';
  if (/iPhone|iPad|iPod/i.test(text)) return 'ios';
  return 'other';
}

function sourceOf(recordings: readonly Recording[]): SharedResult['capture']['source'] {
  if (recordings.some((r) => r.processor !== 'worklet' && r.processor !== 'script-processor')) return 'not-microphone';
  return recordings.some((r) => r.processor === 'script-processor') ? 'script-processor' : 'worklet';
}

function condition(stats: ConditionStats | null): SharedCondition | null {
  if (!stats) return null;
  const perMinute = stats.impulses ? stats.impulses.perMinute : NaN;
  return { leqDb: stats.leqDb, blocks: stats.blocks, thumpsPerMinute: perMinute === perMinute ? perMinute : null };
}

/** Collects from a result what is worth sharing. */
export function shareResult(input: ShareInput): SharedResult {
  const { result, verdict, recordings } = input;
  const figure = measuredFigure(result);
  const reasons: SharedReason[] = [...result.reasons];
  for (const blocker of verdict.blockers) if (!reasons.includes(blocker)) reasons.push(blocker);

  const plan = result.kind === 'ab' ? (input.plan ?? recordings[0]?.plan) : undefined;
  const blocks = plan ? planBlocks(plan) : [];
  const background = result.kind === 'ab' ? (result.background ? result.background.db : null) : result.backgroundDb;
  const spectra = result.spectra;

  return {
    kind: result.kind,
    trust: verdict.trust,
    status: result.status,
    reasons,
    difference: figure ? { db: figure.quietMinusNormalDb, ci95: figure.ci95 } : null,
    pairs: result.kind === 'ab' && result.difference ? result.difference.n : 0,
    normal: condition(result.normal),
    quiet: condition(result.quiet),
    durationSeconds: recordings.reduce((sum, r) => sum + r.durationSeconds, 0),
    missingSeconds: verdict.missingSeconds,
    clippedSeconds: recordings.reduce((sum, r) => sum + r.clippedSeconds.length, 0),
    backgroundDb: background,
    alignment:
      result.kind === 'ab' && result.alignment
        ? { offsetSeconds: result.alignment.offsetSeconds, stretch: result.alignment.stretch, ratio: result.alignment.search?.ratio ?? null }
        : null,
    capture: {
      source: sourceOf(recordings),
      agc: processingState(recordings.map((r) => r.agcActive)),
      noiseSuppression: processingState(recordings.map((r) => r.noiseSuppressionActive)),
      echoCancellation: processingState(recordings.map((r) => r.echoCancellationActive)),
      sampleRate: recordings[0]?.sampleRate ?? 0,
      platform: platformOf(recordings.map((r) => r.userAgent)),
    },
    plan: plan
      ? { blocks: blocks.length, seconds: plan.totalSeconds, quietLevel: [...new Set(blocks.filter((b) => b.quiet).map((b) => b.level))].sort().join('+'), byHand: plan.switchedByHand === true }
      : null,
    bandsDb: spectra ? spectra.reductionDb.map((v) => (v === v ? 0 - v : null)) : null,
    hushVersion: input.hushVersion,
  };
}

// ── Binary layout ───────────────────────────────────────────────────────────

const PREFIX = 'hr1~';
const LAYOUT_VERSION = 1;

/** Bit positions in the reasons field. Append only: a position, once shipped, keeps its meaning. */
const REASON_BITS: readonly SharedReason[] = [
  'too-short',
  'not-aligned',
  'few-blocks',
  'interval-includes-zero',
  'below-audible',
  'near-background',
  'clipping',
  'agc-on',
  'agc-suspected',
  'order-unconfirmed',
  'quiet-louder',
  'many-outliers',
  'marginal-fit',
  'background-unknown',
  'background-close',
  'setup-differs',
  'gaps',
  'marks-disagree',
  'single-mark',
  'phone-moved',
  'step-wrong',
];
const TRUSTS: readonly Trust[] = ['none', 'reserved', 'solid'];
const STATUSES: readonly SharedResult['status'][] = ['ok', 'not-aligned', 'too-short'];
const SOURCES: readonly SharedResult['capture']['source'][] = ['worklet', 'script-processor', 'not-microphone'];
const STATES: readonly ProcessingState[] = ['off', 'on', 'unknown'];
const PLATFORMS: readonly SharedResult['capture']['platform'][] = ['other', 'android', 'ios'];

/** Marks "no value" in a signed 16-bit field. */
const NONE_I16 = -32768;
const NONE_U16 = 0xffff;
const NONE_I8 = -128;
const MAX_LEVEL_NAME = 24;

/** Steps the figures are stored in. */
const DIFFERENCE_STEP_DB = 0.01;
const LEVEL_STEP_DB = 0.1;
const THUMP_STEP = 0.1;
const STRETCH_STEP = 0.0001;
const RATIO_STEP = 0.1;
const BAND_STEP_DB = 0.5;
const SAMPLE_RATE_STEP = 10;

/** Bits of the flags byte at the end. */
const BY_HAND = 1;

class Writer {
  private readonly bytes: number[] = [];

  u8(value: number): void {
    this.bytes.push(Math.max(0, Math.min(0xff, Math.round(value))));
  }

  i8(value: number): void {
    this.u8(Math.max(-127, Math.min(127, Math.round(value))) & 0xff);
  }

  u16(value: number): void {
    const v = Math.max(0, Math.min(0xffff, Math.round(value)));
    this.bytes.push(v & 0xff, v >> 8);
  }

  /** Signed 16 bits, clamped short of the value that means "none". */
  i16(value: number): void {
    const v = Math.max(-32767, Math.min(32767, Math.round(value))) & 0xffff;
    this.bytes.push(v & 0xff, v >> 8);
  }

  u24(value: number): void {
    const v = Math.max(0, Math.min(0xffffff, Math.round(value)));
    this.bytes.push(v & 0xff, (v >> 8) & 0xff, v >> 16);
  }

  u32(value: number): void {
    this.u16(value & 0xffff);
    this.u16(value >>> 16);
  }

  noneI16(): void {
    this.bytes.push(NONE_I16 & 0xff, (NONE_I16 >> 8) & 0xff);
  }

  noneI8(): void {
    this.bytes.push(NONE_I8 & 0xff);
  }

  finish(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

class Reader {
  private at = 0;

  constructor(private readonly bytes: Uint8Array) {}

  get done(): boolean {
    return this.at >= this.bytes.length;
  }

  u8(): number {
    if (this.at >= this.bytes.length) throw new Error('result code is cut short');
    return this.bytes[this.at++]!;
  }

  i8(): number {
    const v = this.u8();
    return v >= 0x80 ? v - 0x100 : v;
  }

  u16(): number {
    return this.u8() | (this.u8() << 8);
  }

  i16(): number {
    const v = this.u16();
    return v >= 0x8000 ? v - 0x10000 : v;
  }

  u24(): number {
    return this.u16() | (this.u8() << 16);
  }

  u32(): number {
    return (this.u16() | (this.u16() << 16)) >>> 0;
  }
}

/** CRC-16/CCITT-FALSE: polynomial 0x1021, start value 0xFFFF. */
function crc16(bytes: Uint8Array, length: number): number {
  let crc = 0xffff;
  for (let i = 0; i < length; i++) {
    crc ^= bytes[i]! << 8;
    for (let bit = 0; bit < 8; bit++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

function pick<T>(list: readonly T[], value: T, what: string): number {
  const index = list.indexOf(value);
  if (index < 0) throw new RangeError(`cannot encode ${what} "${String(value)}"`);
  return index;
}

function at<T>(list: readonly T[], index: number, what: string): T {
  const value = list[index];
  if (value === undefined) throw new Error(`result code names an unknown ${what}`);
  return value;
}

const finite = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isFinite(value);

function versionParts(version: string): [number, number, number] {
  const parts = version.split('.').map((p) => parseInt(p, 10));
  const part = (i: number) => (Number.isFinite(parts[i]) ? Math.max(0, Math.min(255, parts[i]!)) : 0);
  return [part(0), part(1), part(2)];
}

/** The compact text form of a shared result. */
export function encodeResult(r: SharedResult): string {
  const w = new Writer();
  w.u8(LAYOUT_VERSION);
  w.u8(
    (r.kind === 'ab' ? 0 : 1) |
      (pick(TRUSTS, r.trust, 'trust') << 1) |
      (pick(STATUSES, r.status, 'status') << 3) |
      (pick(SOURCES, r.capture.source, 'source') << 5) |
      (r.difference ? 0x80 : 0),
  );
  let reasons = 0;
  for (const reason of r.reasons) reasons |= 1 << pick(REASON_BITS, reason, 'reason');
  w.u32(reasons >>> 0);
  w.i16(r.difference ? r.difference.db / DIFFERENCE_STEP_DB : 0);
  w.i16(r.difference ? r.difference.ci95[0] / DIFFERENCE_STEP_DB : 0);
  w.i16(r.difference ? r.difference.ci95[1] / DIFFERENCE_STEP_DB : 0);
  w.u8(Math.min(255, r.pairs));
  for (const c of [r.normal, r.quiet]) {
    // Three states: a condition with a level, a condition without one, and no condition at all.
    w.u8(c ? (finite(c.leqDb) ? 2 : 1) : 0);
    w.i16(c && finite(c.leqDb) ? c.leqDb / LEVEL_STEP_DB : 0);
    w.u8(c ? Math.min(255, c.blocks) : 0);
    w.u16(c && finite(c.thumpsPerMinute) ? Math.min(NONE_U16 - 1, c.thumpsPerMinute / THUMP_STEP) : NONE_U16);
  }
  w.u24(r.durationSeconds);
  w.u16(r.missingSeconds);
  w.u16(r.clippedSeconds);
  if (finite(r.backgroundDb)) w.i16(r.backgroundDb / LEVEL_STEP_DB);
  else w.noneI16();
  // How the plan was placed: 0 not at all, 1 by the sound, 2 by moments the owner marked.
  w.u8(r.alignment ? (r.alignment.ratio === null ? 2 : 1) : 0);
  w.i16(r.alignment ? r.alignment.offsetSeconds : 0);
  w.u16(r.alignment ? r.alignment.stretch / STRETCH_STEP : 0);
  w.u16(r.alignment ? (r.alignment.ratio ?? 0) / RATIO_STEP : 0);
  w.u8(
    pick(STATES, r.capture.agc, 'state') |
      (pick(STATES, r.capture.noiseSuppression, 'state') << 2) |
      (pick(STATES, r.capture.echoCancellation, 'state') << 4) |
      (pick(PLATFORMS, r.capture.platform, 'platform') << 6),
  );
  w.u16(r.capture.sampleRate / SAMPLE_RATE_STEP);
  for (const part of versionParts(r.hushVersion)) w.u8(part);
  w.u8(r.plan ? Math.min(255, r.plan.blocks) : 0);
  w.u24(r.plan ? r.plan.seconds : 0);
  // Printable ASCII only, so the code never depends on how a forum treats other characters.
  const level = r.plan ? r.plan.quietLevel.replace(/[^\x20-\x7e]/g, '?').slice(0, MAX_LEVEL_NAME) : '';
  w.u8(r.plan ? level.length + 1 : 0);
  for (let i = 0; i < level.length; i++) w.u8(level.charCodeAt(i));
  w.u8(r.bandsDb ? r.bandsDb.length : 0);
  for (const band of r.bandsDb ?? []) {
    if (finite(band)) w.i8(band / BAND_STEP_DB);
    else w.noneI8();
  }
  // Added after the first layout shipped. Readers ignore bytes past the bands, so a code without it stays the same and an old page still reads one with it.
  if (r.plan?.byHand) w.u8(BY_HAND);
  const body = w.finish();
  const out = new Uint8Array(body.length + 2);
  out.set(body);
  const crc = crc16(body, body.length);
  out[body.length] = crc & 0xff;
  out[body.length + 1] = crc >> 8;
  return PREFIX + bytesToBase64(out).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Reads a result code. `text` may be the code alone or any text that contains
 * one, such as a whole forum post. Throws when there is no code, when it is
 * damaged, or when it was written by a newer layout.
 */
export function decodeResult(text: string): SharedResult {
  const match = /hr1~([A-Za-z0-9_-]+)/.exec(text);
  if (!match) throw new Error('no result code found: it starts with "hr1~"');
  const bytes = base64ToBytes(match[1]!);
  if (bytes.length < 4) throw new Error('result code is cut short');
  const bodyLength = bytes.length - 2;
  if (crc16(bytes, bodyLength) !== (bytes[bodyLength]! | (bytes[bodyLength + 1]! << 8))) {
    throw new Error('result code is damaged: its checksum does not match');
  }
  const r = new Reader(bytes.subarray(0, bodyLength));
  const layout = r.u8();
  if (layout !== LAYOUT_VERSION) throw new Error(`result code uses layout ${layout}, which this version cannot read`);
  const head = r.u8();
  const kind: SharedResult['kind'] = head & 1 ? 'two-recordings' : 'ab';
  const trust = at(TRUSTS, (head >> 1) & 3, 'trust level');
  const status = at(STATUSES, (head >> 3) & 3, 'status');
  const source = at(SOURCES, (head >> 5) & 3, 'source');
  const hasDifference = (head & 0x80) !== 0;

  const reasonBits = r.u32();
  const reasons: SharedReason[] = [];
  for (let bit = 0; bit < 32; bit++) {
    if (!((reasonBits >>> bit) & 1)) continue;
    reasons.push(at(REASON_BITS, bit, 'reason'));
  }

  const db = r.i16() * DIFFERENCE_STEP_DB;
  const lo = r.i16() * DIFFERENCE_STEP_DB;
  const hi = r.i16() * DIFFERENCE_STEP_DB;
  const pairs = r.u8();
  const conditions: (SharedCondition | null)[] = [];
  for (let i = 0; i < 2; i++) {
    const state = r.u8();
    const leq = r.i16() * LEVEL_STEP_DB;
    const blocks = r.u8();
    const thumps = r.u16();
    conditions.push(state === 0 ? null : { leqDb: state === 2 ? leq : NaN, blocks, thumpsPerMinute: thumps === NONE_U16 ? null : thumps * THUMP_STEP });
  }
  const durationSeconds = r.u24();
  const missing = r.u16();
  const clipped = r.u16();
  const background = r.i16();
  const placed = r.u8();
  const offsetSeconds = r.i16();
  const stretch = r.u16() * STRETCH_STEP;
  const ratio = r.u16() * RATIO_STEP;
  const processing = r.u8();
  const sampleRate = r.u16() * SAMPLE_RATE_STEP;
  const hushVersion = `${r.u8()}.${r.u8()}.${r.u8()}`;
  const planBlockCount = r.u8();
  const planSeconds = r.u24();
  const levelField = r.u8();
  let quietLevel = '';
  for (let i = 1; i < levelField; i++) quietLevel += String.fromCharCode(r.u8());
  const bandCount = r.u8();
  const bandsDb: (number | null)[] = [];
  for (let i = 0; i < bandCount; i++) {
    const v = r.i8();
    bandsDb.push(v === NONE_I8 ? null : v * BAND_STEP_DB);
  }

  const flags = r.done ? 0 : r.u8();

  return {
    kind,
    trust,
    status,
    reasons,
    difference: hasDifference ? { db, ci95: [lo, hi] } : null,
    pairs,
    normal: conditions[0]!,
    quiet: conditions[1]!,
    durationSeconds,
    missingSeconds: missing,
    clippedSeconds: clipped,
    backgroundDb: background === NONE_I16 ? null : background * LEVEL_STEP_DB,
    alignment: placed === 0 ? null : { offsetSeconds, stretch, ratio: placed === 2 ? null : ratio },
    capture: {
      source,
      agc: at(STATES, processing & 3, 'processing state'),
      noiseSuppression: at(STATES, (processing >> 2) & 3, 'processing state'),
      echoCancellation: at(STATES, (processing >> 4) & 3, 'processing state'),
      sampleRate,
      platform: at(PLATFORMS, (processing >> 6) & 3, 'platform'),
    },
    plan: levelField > 0 ? { blocks: planBlockCount, seconds: planSeconds, quietLevel, byHand: (flags & BY_HAND) !== 0 } : null,
    bandsDb: bandCount > 0 ? bandsDb : null,
    hushVersion,
  };
}
