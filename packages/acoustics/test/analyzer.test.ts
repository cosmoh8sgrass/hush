import { describe, expect, it } from 'vitest';
import {
  StreamAnalyzer,
  THIRD_OCTAVE_CENTRES_HZ,
  analyzeBuffer,
  frameLevels,
  type FastFrame,
  type SecondFrame,
} from '../src/index.js';
import { add, sine, whiteNoise } from './synth.js';

function feed(analyzer: StreamAnalyzer, signal: Float32Array, blockSize: number): void {
  for (let start = 0; start < signal.length; start += blockSize) {
    analyzer.push(signal.subarray(start, Math.min(signal.length, start + blockSize)));
  }
}

describe('stream analyzer', () => {
  for (const sampleRate of [44100, 48000]) {
    it(`produces the same fast levels as the one-shot function at ${sampleRate} Hz, whatever the block size`, () => {
      const signal = add(whiteNoise(0.03, 5, sampleRate, 6), sine(700, 0.1, 5, sampleRate));
      const reference = frameLevels(signal, sampleRate, 0.125);
      for (const blockSize of [128, 2048, 4096, 5000]) {
        const analyzer = new StreamAnalyzer(sampleRate);
        feed(analyzer, signal, blockSize);
        const trace = analyzer.toTrace();
        expect(trace.frameSeconds).toBe(0.125);
        expect(trace.levels.length).toBe(reference.length);
        for (let i = 0; i < reference.length; i++) expect(trace.levels[i]).toBeCloseTo(reference[i]!, 3);
      }
    });
  }

  it('reports a level, a spectrum and a tone for every second', () => {
    const sampleRate = 48000;
    const fast: FastFrame[] = [];
    const seconds: SecondFrame[] = [];
    const analyzer = new StreamAnalyzer(sampleRate, { onFast: (f) => fast.push(f), onSecond: (s) => seconds.push(s) });
    feed(analyzer, add(whiteNoise(0.01, 4.3, sampleRate, 2), sine(2000, 0.1, 4.3, sampleRate)), 2048);
    expect(seconds.length).toBe(4);
    expect(fast.length).toBe(34);
    expect(fast[9]!.timeSeconds).toBeCloseTo(9 * 0.125, 9);
    const band = THIRD_OCTAVE_CENTRES_HZ.indexOf(2000);
    for (const second of seconds.slice(1)) {
      // A 2 kHz sine of amplitude 0.1 is −20 dBFS; the A-weighting adds 1.2 dB there.
      expect(second.bandsDb[band]).toBeCloseTo(-20, 0);
      expect(second.db).toBeCloseTo(-20 + 1.2, 0);
      expect(second.tone).not.toBeNull();
      expect(Math.abs(second.tone!.frequencyHz - 2000)).toBeLessThan(5);
      expect(second.clippedSamples).toBe(0);
    }
    const trace = analyzer.toTrace();
    expect(trace.bands.levels.length).toBe(4 * THIRD_OCTAVE_CENTRES_HZ.length);
    expect(trace.tones.frequencyHz.length).toBe(4);
    expect(analyzer.elapsedSeconds).toBeCloseTo(4.3, 2);
  });

  it('reports no tone in plain noise', () => {
    const analyzer = analyzeBuffer(whiteNoise(0.05, 30, 48000, 12), 48000);
    const tones = analyzer.toTrace().tones.frequencyHz;
    expect(tones.length).toBe(30);
    for (const hz of tones) expect(hz).toBeNaN();
  });

  it('counts clipped samples and remembers which seconds held them', () => {
    const sampleRate = 48000;
    const signal = sine(500, 0.5, 4, sampleRate);
    // 100 samples pinned at full scale in the third second.
    for (let i = 0; i < 100; i++) signal[Math.round(2.5 * sampleRate) + i] = i % 2 === 0 ? 1 : -1;
    const analyzer = analyzeBuffer(signal, sampleRate);
    expect(analyzer.clippedSamples).toBe(100);
    expect(analyzer.toTrace().clippedSeconds).toEqual([2]);
    expect(analyzer.peak).toBe(1);
  });

  it('does not call a loud but unclipped signal clipped', () => {
    const analyzer = analyzeBuffer(sine(500, 0.95, 2, 48000), 48000);
    expect(analyzer.clippedSamples).toBe(0);
    expect(analyzer.peak).toBeCloseTo(0.95, 2);
  });

  it('fills a pause in capture with empty frames so the trace stays on the wall clock', () => {
    const sampleRate = 48000;
    const block = 4800;
    const signal = sine(1000, 0.2, 6, sampleRate);
    const gaps: { atSeconds: number; seconds: number }[] = [];
    const analyzer = new StreamAnalyzer(sampleRate, { onGap: (g) => gaps.push(g) });
    let wallMs = 1_000_000;
    for (let start = 0; start < signal.length; start += block) {
      // After two seconds of audio the page is suspended for ten seconds.
      wallMs += start === 2 * sampleRate ? 10_100 : 100;
      analyzer.push(signal.subarray(start, start + block), wallMs);
    }
    const trace = analyzer.toTrace();
    expect(gaps.length).toBe(1);
    expect(gaps[0]!.atSeconds).toBeCloseTo(2, 6);
    expect(gaps[0]!.seconds).toBeCloseTo(10, 6);
    expect(analyzer.elapsedSeconds).toBeCloseTo(16, 6);
    expect(analyzer.audioSeconds).toBeCloseTo(6, 6);
    expect(trace.levels.length).toBe(16 * 8);
    for (let i = 0; i < trace.levels.length; i++) {
      const inGap = i >= 16 && i < 96;
      if (inGap) expect(trace.levels[i], `frame ${i}`).toBeNaN();
      else if (i > 2 && !(i >= 96 && i < 98)) expect(trace.levels[i], `frame ${i}`).toBeCloseTo(-13.98, 1);
    }
    const band = THIRD_OCTAVE_CENTRES_HZ.indexOf(1000);
    const bandsAt = (second: number) => trace.bands.levels[second * THIRD_OCTAVE_CENTRES_HZ.length + band]!;
    expect(bandsAt(1)).toBeCloseTo(-13.98, 1);
    for (let second = 2; second < 12; second++) expect(bandsAt(second)).toBeNaN();
    expect(bandsAt(13)).toBeCloseTo(-13.98, 1);
  });

  it('does not mistake ordinary delivery jitter for a pause', () => {
    const analyzer = new StreamAnalyzer(48000);
    const signal = sine(1000, 0.2, 3, 48000);
    let wallMs = 5_000;
    for (let start = 0, i = 0; start < signal.length; start += 2048, i++) {
      wallMs += 2048 / 48 + (i % 2 === 0 ? 40 : -40);
      analyzer.push(signal.subarray(start, start + 2048), wallMs);
    }
    expect(analyzer.gaps.length).toBe(0);
    expect(analyzer.toTrace().levels.some((v) => Number.isNaN(v))).toBe(false);
  });

  it('rejects a fast frame that does not divide one second', () => {
    expect(() => new StreamAnalyzer(48000, { fastSeconds: 0.3 })).toThrow(RangeError);
  });
});

describe('the clock of the trace', () => {
  const RATE = 48000;
  const CHUNK = 2048;
  const chunkMs = (1000 * CHUNK) / RATE;
  /** A minute of chunks, stamped with the time they were heard. `heard` picks those that arrive and may delay their stamp. */
  const minute = (heard: (i: number) => number | null): StreamAnalyzer => {
    const analyzer = new StreamAnalyzer(RATE);
    for (let i = 0; i < 60_000 / chunkMs; i++) {
      const late = heard(i);
      if (late !== null) analyzer.push(new Float32Array(CHUNK).fill(0.1), 1e6 + i * chunkMs + late);
    }
    return analyzer;
  };

  it('stays with the wall when a busy phone keeps losing pieces far too short to be noticed one by one', () => {
    const analyzer = minute((i) => (i % 10 === 9 ? null : 0));
    expect(analyzer.audioSeconds).toBeLessThan(55);
    expect(Math.abs(analyzer.elapsedSeconds - 60)).toBeLessThan(0.7);
  });

  it('does not take a late delivery for lost sound when all of it arrives', () => {
    // Every five seconds the audio thread stands still for 0.4 s and then catches up.
    const analyzer = minute((i) => (i % 117 < 10 ? 400 - (i % 117) * 40 : 0));
    expect(analyzer.gaps).toEqual([]);
  });
});
