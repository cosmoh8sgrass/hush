/**
 * Streaming reduction of microphone audio to the small amount of data the
 * meter keeps: a fast A-weighted level trace, and per second a third-octave
 * spectrum, the strongest tone and a clipping count. Audio goes in block by
 * block and is not retained.
 *
 * This file has no browser dependencies so that everything the capture
 * controller does to the signal can be unit tested.
 */

import { THIRD_OCTAVE_BAND_COUNT, THIRD_OCTAVE_CENTRES_HZ, ThirdOctaveLayout } from './bands.js';
import { DEFAULT_FFT_SIZE, WelchAccumulator } from './fft.js';
import { FAST_FRAME_SECONDS, meanSquareToDb } from './levels.js';
import { findTones, type Tone } from './tonality.js';
import type { LevelTrace, RecordingGap } from './types.js';
import { AWeightingFilter } from './weighting.js';

/**
 * A sample at or beyond this magnitude is counted as clipped. Slightly under
 * 1.0 because converters and resamplers in the capture chain flatten peaks a
 * little below nominal full scale.
 */
export const CLIP_THRESHOLD = 0.99;

/**
 * Per-second spectra average only about a dozen FFT segments, so noise alone
 * produces peaks of several dB. The per-second tone tracker therefore uses a
 * higher bar than the 8 dB default for long averages.
 */
export const PER_SECOND_TONE_PROMINENCE_DB = 10;

export interface FastFrame {
  /** Seconds from the start of the trace to the start of this frame. */
  timeSeconds: number;
  /** LAeq of the frame, dBFS(A); NaN for a frame that fell in a gap. */
  db: number;
}

export interface SecondFrame {
  timeSeconds: number;
  /** LAeq of the second, dBFS(A); NaN if any of it fell in a gap. */
  db: number;
  /** Third-octave levels, dBFS unweighted. NaN if the second was interrupted. */
  bandsDb: Float32Array;
  /** Strongest tone of the second, or null. */
  tone: Tone | null;
  clippedSamples: number;
  /** Largest absolute sample value in the second. */
  peak: number;
}

export interface AnalyzerOptions {
  /** Fast frame length, default 0.125 s. One second must be a whole number of fast frames. */
  fastSeconds?: number;
  /** Default 8192. */
  fftSize?: number;
  /** When the trace falls behind the wall clock by more than this, at once or bit by bit, the difference is filled in as a gap. Default 0.5 s. */
  gapThresholdSeconds?: number;
  onFast?: (frame: FastFrame) => void;
  onSecond?: (frame: SecondFrame) => void;
  onGap?: (gap: RecordingGap) => void;
}

/** Append-only Float32 storage that doubles when full. */
class GrowableFloat32 {
  private data: Float32Array;
  length = 0;

  constructor(initialCapacity = 1024) {
    this.data = new Float32Array(initialCapacity);
  }

  private reserve(extra: number): void {
    if (this.length + extra <= this.data.length) return;
    let capacity = this.data.length * 2;
    while (capacity < this.length + extra) capacity *= 2;
    const next = new Float32Array(capacity);
    next.set(this.data.subarray(0, this.length));
    this.data = next;
  }

  push(value: number): void {
    this.reserve(1);
    this.data[this.length++] = value;
  }

  pushAll(values: ArrayLike<number>): void {
    this.reserve(values.length);
    this.data.set(values, this.length);
    this.length += values.length;
  }

  pushRepeated(value: number, count: number): void {
    this.reserve(count);
    this.data.fill(value, this.length, this.length + count);
    this.length += count;
  }

  toArray(): Float32Array {
    return this.data.slice(0, this.length);
  }
}

export class StreamAnalyzer {
  readonly sampleRate: number;
  readonly fastSeconds: number;
  readonly fftSize: number;
  private readonly fastPerSecond: number;
  private readonly gapThresholdSeconds: number;
  private readonly options: AnalyzerOptions;

  private readonly filter: AWeightingFilter;
  private weighted = new Float32Array(0);
  private readonly welch: WelchAccumulator;
  private readonly layout: ThirdOctaveLayout;
  private readonly fftBuffer: Float32Array;
  private fftFill = 0;
  private readonly binScratch: Float64Array;

  /** Samples on the trace timeline so far, gaps included. */
  private timelineSamples = 0;
  private fastIndex = 0;
  private fastSum = 0;
  private fastCount = 0;
  private fastBroken = false;
  private secondSum = 0;
  private secondCount = 0;
  private secondBroken = false;
  private secondClipped = 0;
  private secondPeak = 0;
  private lastWallMs: number | null = null;
  /** Wall clock minus trace, milliseconds, when the first block had been taken in. */
  private clockOffsetMs = 0;
  /** Least the trace was behind the wall clock since the last look, seconds. */
  private leastLag = Infinity;
  private lagLookedAt = 0;

  private readonly levelStore = new GrowableFloat32(4096);
  private readonly bandStore = new GrowableFloat32(THIRD_OCTAVE_BAND_COUNT * 512);
  private readonly toneHzStore = new GrowableFloat32(512);
  private readonly toneDbStore = new GrowableFloat32(512);
  private readonly clippedSecondList: number[] = [];
  private readonly gapList: RecordingGap[] = [];
  private clippedTotal = 0;
  private peakTotal = 0;
  private audioSamples = 0;

  constructor(sampleRate: number, options: AnalyzerOptions = {}) {
    this.sampleRate = sampleRate;
    this.options = options;
    this.fastSeconds = options.fastSeconds ?? FAST_FRAME_SECONDS;
    this.fastPerSecond = Math.round(1 / this.fastSeconds);
    if (Math.abs(this.fastPerSecond * this.fastSeconds - 1) > 1e-9) {
      throw new RangeError(`one second must be a whole number of fast frames, got ${this.fastSeconds} s`);
    }
    this.fftSize = options.fftSize ?? DEFAULT_FFT_SIZE;
    this.gapThresholdSeconds = options.gapThresholdSeconds ?? 0.5;
    this.filter = new AWeightingFilter(sampleRate);
    this.welch = new WelchAccumulator(this.fftSize);
    this.layout = new ThirdOctaveLayout(sampleRate, this.fftSize);
    this.fftBuffer = new Float32Array(this.fftSize);
    this.binScratch = new Float64Array(this.welch.binCount);
  }

  /** Seconds of trace so far, gaps included. */
  get elapsedSeconds(): number {
    return this.timelineSamples / this.sampleRate;
  }

  /** Seconds of audio actually analysed. */
  get audioSeconds(): number {
    return this.audioSamples / this.sampleRate;
  }

  get clippedSamples(): number {
    return this.clippedTotal;
  }

  get peak(): number {
    return this.peakTotal;
  }

  get gaps(): readonly RecordingGap[] {
    return this.gapList;
  }

  /**
   * Feeds a block of samples (−1..1). `wallMs`, if given, is the wall-clock
   * time in milliseconds at which the block was captured; it is used only to
   * notice that sound was lost: all at once (phone locked, tab suspended) or in
   * many pieces too short to stand out one by one (a busy phone). The missing time
   * is filled with NaN frames so the trace stays on the wall clock and can still
   * be lined up with the print.
   */
  push(block: Float32Array, wallMs?: number): void {
    if (wallMs !== undefined) this.followClock(block.length / this.sampleRate, wallMs);
    const n = block.length;
    if (n === 0) return;
    if (this.weighted.length < n) this.weighted = new Float32Array(n);
    const weighted = this.filter.process(block, this.weighted.subarray(0, n));

    let pos = 0;
    while (pos < n) {
      const boundary = Math.round((this.fastIndex + 1) * this.fastSeconds * this.sampleRate);
      const take = Math.min(n - pos, boundary - this.timelineSamples);
      let sum = 0;
      let clipped = 0;
      let peak = this.secondPeak;
      for (let i = pos; i < pos + take; i++) {
        const w = weighted[i]!;
        sum += w * w;
        const a = Math.abs(block[i]!);
        if (a > peak) peak = a;
        if (a >= CLIP_THRESHOLD) clipped++;
      }
      this.fastSum += sum;
      this.fastCount += take;
      this.secondSum += sum;
      this.secondCount += take;
      this.secondClipped += clipped;
      this.secondPeak = peak;
      this.feedSpectrum(block, pos, take);
      pos += take;
      this.timelineSamples += take;
      this.audioSamples += take;
      if (this.timelineSamples >= boundary) this.closeFastFrame();
    }
  }

  private followClock(blockSeconds: number, wallMs: number): void {
    const last = this.lastWallMs;
    this.lastWallMs = wallMs;
    const lag = (): number => (wallMs - this.clockOffsetMs) / 1000 - this.elapsedSeconds - blockSeconds;
    if (last === null) {
      this.clockOffsetMs = wallMs - 1000 * (this.elapsedSeconds + blockSeconds);
      return;
    }
    const jump = (wallMs - last) / 1000 - blockSeconds;
    if (jump > this.gapThresholdSeconds) {
      this.insertGap(jump);
      this.leastLag = Infinity;
    }
    // A block can come late and the ones after it catch up. Sound is lost only when the trace stayed behind for a whole second.
    this.leastLag = Math.min(this.leastLag, lag());
    if (this.elapsedSeconds - this.lagLookedAt < 1) return;
    if (this.leastLag > this.gapThresholdSeconds) this.insertGap(this.leastLag);
    this.leastLag = Infinity;
    this.lagLookedAt = this.elapsedSeconds;
  }

  /**
   * Marks `seconds` of missing audio. The gap is rounded outwards to whole
   * fast frames; the frame under way and the second under way are discarded.
   */
  insertGap(seconds: number): void {
    if (!(seconds > 0)) return;
    const atSeconds = this.elapsedSeconds;
    const target = this.timelineSamples + Math.round(seconds * this.sampleRate);
    this.fastBroken = true;
    this.secondBroken = true;
    for (;;) {
      const boundary = Math.round((this.fastIndex + 1) * this.fastSeconds * this.sampleRate);
      this.timelineSamples = boundary;
      this.closeFastFrame();
      if (boundary >= target) break;
      this.fastBroken = true;
      this.secondBroken = true;
    }
    // Whatever second the gap ended in has lost audio, even if a new second has just begun.
    if (this.fastIndex % this.fastPerSecond !== 0) this.secondBroken = true;
    // Audio from before the gap must not share an FFT segment with audio from after it.
    this.fftFill = 0;
    const gap = { atSeconds, seconds: this.elapsedSeconds - atSeconds };
    this.gapList.push(gap);
    this.options.onGap?.(gap);
  }

  private feedSpectrum(block: Float32Array, from: number, count: number): void {
    const size = this.fftSize;
    const hop = size >> 1;
    let pos = from;
    let left = count;
    while (left > 0) {
      const take = Math.min(left, size - this.fftFill);
      this.fftBuffer.set(block.subarray(pos, pos + take), this.fftFill);
      this.fftFill += take;
      pos += take;
      left -= take;
      if (this.fftFill === size) {
        this.welch.add(this.fftBuffer);
        this.fftBuffer.copyWithin(0, hop);
        this.fftFill = hop;
      }
    }
  }

  private closeFastFrame(): void {
    const timeSeconds = this.fastIndex * this.fastSeconds;
    const db = this.fastBroken || this.fastCount === 0 ? NaN : meanSquareToDb(this.fastSum / this.fastCount);
    this.levelStore.push(db);
    this.fastIndex++;
    this.fastSum = 0;
    this.fastCount = 0;
    this.fastBroken = false;
    this.options.onFast?.({ timeSeconds, db });
    if (this.fastIndex % this.fastPerSecond === 0) this.closeSecond();
  }

  private closeSecond(): void {
    const secondIndex = this.fastIndex / this.fastPerSecond - 1;
    const broken = this.secondBroken || this.secondCount === 0 || this.welch.segmentCount === 0;
    const bandsDb = new Float32Array(THIRD_OCTAVE_BAND_COUNT);
    let tone: Tone | null = null;
    if (broken) {
      bandsDb.fill(NaN);
    } else {
      const power = this.welch.read(this.binScratch);
      this.layout.levels(power, bandsDb);
      tone =
        findTones(
          { power, binHz: this.sampleRate / this.fftSize, fftSize: this.fftSize, sampleRate: this.sampleRate, segments: this.welch.segmentCount },
          { minProminenceDb: PER_SECOND_TONE_PROMINENCE_DB, maxTones: 1 },
        )[0] ?? null;
    }
    const db = this.secondBroken || this.secondCount === 0 ? NaN : meanSquareToDb(this.secondSum / this.secondCount);
    this.bandStore.pushAll(bandsDb);
    this.toneHzStore.push(tone ? tone.frequencyHz : NaN);
    this.toneDbStore.push(tone ? tone.prominenceDb : NaN);
    if (this.secondClipped > 0) this.clippedSecondList.push(secondIndex);
    this.clippedTotal += this.secondClipped;
    if (this.secondPeak > this.peakTotal) this.peakTotal = this.secondPeak;
    const frame: SecondFrame = {
      timeSeconds: secondIndex,
      db,
      bandsDb,
      tone,
      clippedSamples: this.secondClipped,
      peak: this.secondPeak,
    };
    this.welch.reset();
    this.secondSum = 0;
    this.secondCount = 0;
    this.secondBroken = false;
    this.secondClipped = 0;
    this.secondPeak = 0;
    this.options.onSecond?.(frame);
  }

  /** A copy of everything reduced so far. Frames still being filled are not included. */
  toTrace(): Required<Pick<LevelTrace, 'frameSeconds' | 'levels' | 'bands' | 'tones' | 'clippedSeconds'>> {
    return {
      frameSeconds: this.fastSeconds,
      levels: this.levelStore.toArray(),
      bands: { frameSeconds: 1, centresHz: [...THIRD_OCTAVE_CENTRES_HZ], levels: this.bandStore.toArray() },
      tones: { frameSeconds: 1, frequencyHz: this.toneHzStore.toArray(), prominenceDb: this.toneDbStore.toArray() },
      clippedSeconds: [...this.clippedSecondList],
    };
  }
}

/** Reduces a whole buffer in one go; the offline counterpart of a live session. */
export function analyzeBuffer(pcm: Float32Array, sampleRate: number, options: AnalyzerOptions = {}): StreamAnalyzer {
  const analyzer = new StreamAnalyzer(sampleRate, options);
  // Blocks of a tenth of a second keep the scratch buffer small for long inputs.
  const blockSize = Math.max(1, Math.round(sampleRate / 10));
  for (let start = 0; start < pcm.length; start += blockSize) {
    analyzer.push(pcm.subarray(start, Math.min(pcm.length, start + blockSize)));
  }
  return analyzer;
}
