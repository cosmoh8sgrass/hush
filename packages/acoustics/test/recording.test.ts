import { describe, expect, it } from 'vitest';
import {
  StreamAnalyzer,
  analyzeAB,
  buildRecording,
  decodePlan,
  encodePlan,
  exportRecording,
  importRecording,
  interpretTrackSettings,
  makeTestPlan,
  planBlocks,
  syntheticTrace,
  validatePlan,
  type PlanTimeline,
  type Recording,
} from '../src/index.js';
import { add, sine, whiteNoise } from './synth.js';

const OFF = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

/** Twelve seconds through the same analyzer the meter uses, with one clipped second and one gap. */
function measuredRecording(): Recording {
  const sampleRate = 48000;
  const analyzer = new StreamAnalyzer(sampleRate);
  const signal = add(whiteNoise(0.02, 12, sampleRate, 4), sine(1500, 0.08, 12, sampleRate));
  signal[Math.round(3.4 * sampleRate)] = 1;
  const half = 6 * sampleRate;
  for (let start = 0; start < half; start += 2048) analyzer.push(signal.subarray(start, Math.min(half, start + 2048)));
  analyzer.insertGap(2);
  for (let start = half; start < signal.length; start += 2048) analyzer.push(signal.subarray(start, Math.min(signal.length, start + 2048)));
  return buildRecording(analyzer, {
    startedAt: '2026-03-01T21:15:00.000Z',
    requested: OFF,
    granted: { ...OFF, sampleRate, channelCount: 1 },
    processor: 'worklet',
    note: 'phone on a shelf, 1 m from the printer',
    backgroundDb: -71.25,
    plan: makeTestPlan({ blocks: 6, seed: 2 }),
  });
}

describe('recording export and import', () => {
  const original = measuredRecording();
  const text = exportRecording(original);
  const restored = importRecording(text);

  it('round-trips the level trace to a hundredth of a dB, gaps included', () => {
    expect(original.levels.length).toBe(14 * 8);
    expect(restored.frameSeconds).toBe(original.frameSeconds);
    expect(restored.levels.length).toBe(original.levels.length);
    let missing = 0;
    for (let i = 0; i < original.levels.length; i++) {
      const a = original.levels[i]!;
      const b = restored.levels[i]!;
      if (Number.isNaN(a)) {
        missing++;
        expect(Number.isNaN(b)).toBe(true);
      } else {
        expect(Math.abs(a - b)).toBeLessThanOrEqual(0.00501);
      }
    }
    expect(missing).toBe(16);
  });

  it('round-trips the band spectra to a quarter of a dB and the tones to the nearest hertz', () => {
    expect(restored.bands!.centresHz).toEqual(original.bands!.centresHz);
    expect(restored.bands!.frameSeconds).toBe(1);
    expect(restored.bands!.levels.length).toBe(original.bands!.levels.length);
    for (let i = 0; i < original.bands!.levels.length; i++) {
      const a = original.bands!.levels[i]!;
      const b = restored.bands!.levels[i]!;
      if (Number.isNaN(a)) expect(Number.isNaN(b)).toBe(true);
      // Half-dB steps, with everything under −120 dB stored as −120.
      else expect(Math.abs(Math.max(a, -120) - b)).toBeLessThanOrEqual(0.2501);
    }
    const tones = original.tones!;
    let found = 0;
    for (let i = 0; i < tones.frequencyHz.length; i++) {
      const f = tones.frequencyHz[i]!;
      if (Number.isNaN(f)) {
        expect(Number.isNaN(restored.tones!.frequencyHz[i]!)).toBe(true);
        continue;
      }
      found++;
      expect(Math.abs(restored.tones!.frequencyHz[i]! - f)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(restored.tones!.prominenceDb[i]! - tones.prominenceDb[i]!)).toBeLessThanOrEqual(0.1251);
      expect(Math.abs(f - 1500)).toBeLessThan(5);
    }
    expect(found).toBeGreaterThanOrEqual(10);
  });

  it('round-trips everything that describes how the recording was made', () => {
    expect(restored.format).toBe('hush-recording');
    expect(restored.version).toBe(1);
    expect(restored.startedAt).toBe('2026-03-01T21:15:00.000Z');
    expect(restored.sampleRate).toBe(48000);
    expect(restored.durationSeconds).toBe(14);
    expect(restored.processor).toBe('worklet');
    expect(restored.requested).toEqual(OFF);
    expect(restored.granted).toEqual({ ...OFF, sampleRate: 48000, channelCount: 1 });
    expect(restored.agcActive).toBe(false);
    expect(restored.noiseSuppressionActive).toBe(false);
    expect(restored.echoCancellationActive).toBe(false);
    expect(restored.clippedSamples).toBe(1);
    expect(restored.clippedSeconds).toEqual([3]);
    expect(restored.peak).toBe(1);
    expect(restored.gaps).toEqual([{ atSeconds: 6, seconds: 2 }]);
    expect(restored.note).toBe('phone on a shelf, 1 m from the printer');
    expect(restored.backgroundDb).toBe(-71.25);
    expect(restored.plan).toEqual(original.plan);
    expect(restored.userAgent).toBeUndefined();
  });

  it('is stable: exporting the imported recording gives the same text', () => {
    expect(exportRecording(restored)).toBe(text);
    expect(importRecording(JSON.parse(text) as object).levels.length).toBe(original.levels.length);
  });

  it('holds reduced data only: far too small to contain the audio', () => {
    // Twelve seconds of 48 kHz audio are 576 000 samples; the export is a few hundred values.
    expect(text.length).toBeLessThan(4000);
    const hour = syntheticTrace({ plan: makeTestPlan({ blocks: 22, seed: 7 }), offsetSeconds: 30, stretch: 1, normalDb: -40, quietDb: -46, noiseDb: 1, frameSeconds: 0.125 });
    const seconds = Math.floor(hour.levels.length / 8);
    const long: Recording = {
      ...original,
      durationSeconds: seconds,
      levels: hour.levels,
      bands: { frameSeconds: 1, centresHz: original.bands!.centresHz, levels: new Float32Array(seconds * original.bands!.centresHz.length).fill(-60) },
      tones: { frameSeconds: 1, frequencyHz: new Float32Array(seconds).fill(NaN), prominenceDb: new Float32Array(seconds).fill(NaN) },
    };
    // 8 levels of 2 bytes, 24 bands of 1 byte and 3 tone bytes a second, plus a third for base64: under 60 characters a second.
    expect(exportRecording(long).length / seconds).toBeLessThan(62);
  });

  it('gives the same A/B result before and after the round trip', () => {
    const plan = makeTestPlan({ blocks: 22, seed: 7 });
    const trace = syntheticTrace({ plan, offsetSeconds: 37, stretch: 1.06, normalDb: -40, quietDb: -46, noiseDb: 1, frameSeconds: 0.125 });
    const recording: Recording = { ...original, durationSeconds: trace.levels.length / 8, levels: trace.levels, bands: undefined, tones: undefined, clippedSeconds: [], gaps: [], plan };
    const back = importRecording(exportRecording(recording));
    const before = analyzeAB(recording, plan);
    const after = analyzeAB(back, back.plan!);
    expect(before.status).toBe('ok');
    expect(after.status).toBe('ok');
    expect(after.difference!.meanDb).toBeCloseTo(before.difference!.meanDb, 2);
    expect(after.difference!.n).toBe(before.difference!.n);
    expect(after.alignment!.offsetSeconds).toBeCloseTo(before.alignment!.offsetSeconds, 0);
  });

  it("keeps the owner's marks, so a saved recording gives the same timing when it is opened again", () => {
    const marked: Recording = { ...original, sync: [{ planSeconds: 420, recordingSeconds: 505.3 }, { planSeconds: 900, recordingSeconds: 989.1 }] };
    expect(importRecording(exportRecording(marked)).sync).toEqual(marked.sync);
    expect(restored.sync).toBeUndefined();
  });

  it('refuses text that is not a recording', () => {
    expect(() => importRecording('{"format":"something-else"}')).toThrow(/not a Hush recording/);
    expect(() => importRecording(JSON.stringify({ ...JSON.parse(text), version: 2 }))).toThrow(/version/);
    expect(() => importRecording(JSON.stringify({ format: 'hush-recording', version: 1 }))).toThrow(/level trace/);
    expect(() => importRecording('not json')).toThrow();
  });
});

describe('what the browser granted', () => {
  it('reports processing as off only when the browser says so', () => {
    const r = interpretTrackSettings(OFF);
    expect(r).toMatchObject({ agcActive: false, noiseSuppressionActive: false, echoCancellationActive: false });
    expect(r.warnings).toEqual([]);
  });

  it('reports gain control as on, with a warning, when the browser kept it', () => {
    const r = interpretTrackSettings({ ...OFF, autoGainControl: true });
    expect(r.agcActive).toBe(true);
    expect(r.warnings.length).toBe(1);
    expect(r.warnings[0]).toContain('gain control');
  });

  it('reports unknown, with a warning, when the browser does not say', () => {
    const r = interpretTrackSettings({ echoCancellation: false });
    expect(r.agcActive).toBe('unknown');
    expect(r.noiseSuppressionActive).toBe('unknown');
    expect(r.warnings.length).toBe(2);
    expect(r.warnings[0]).toContain('does not report');
  });

  it('carries the unknown state into a built recording', () => {
    const analyzer = new StreamAnalyzer(48000);
    analyzer.push(whiteNoise(0.01, 1.5, 48000, 1));
    const recording = buildRecording(analyzer, { startedAt: new Date('2026-03-01T00:00:00Z'), requested: OFF, granted: {} });
    expect(recording.agcActive).toBe('unknown');
    expect(importRecording(exportRecording(recording)).agcActive).toBe('unknown');
    expect(recording.startedAt).toBe('2026-03-01T00:00:00.000Z');
  });
});

describe('plan text', () => {
  const plan = makeTestPlan({ blocks: 22, seed: 7 });

  it('round-trips a plan through the compact form', () => {
    const text = encodePlan(plan);
    expect(text.startsWith('hp2~')).toBe(true);
    expect(decodePlan(text)).toEqual(plan);
    // Short enough for a QR code a phone reads easily.
    expect(text.length).toBeLessThan(200);
    expect(text).toMatch(/^[A-Za-z0-9~.,_%-]+$/);
  });

  it('carries when the first layer starts and the layer number of each block, which the owner taps by', () => {
    const timed: PlanTimeline = {
      totalSeconds: 1500,
      firstLayerSeconds: 421.5,
      segments: [
        { quiet: false, level: 'normal', start: 450, end: 600, layer: 3 },
        { quiet: true, level: 'night', start: 600, end: 700.2, layer: 41 },
      ],
    };
    expect(decodePlan(encodePlan(timed))).toEqual(timed);
    expect(decodePlan(JSON.stringify(timed))).toEqual(timed);
  });

  it('keeps gaps between segments, tenths of a second and awkward level names', () => {
    const odd: PlanTimeline = {
      totalSeconds: 700.5,
      segments: [
        { quiet: false, level: 'normal', start: 12.3, end: 100 },
        { quiet: true, level: 'night, deep ~ 2', start: 100, end: 250.7 },
        { quiet: false, level: 'normal', start: 300, end: 480 },
        { quiet: true, level: 'q-n', start: 480, end: 700.5 },
      ],
    };
    expect(decodePlan(encodePlan(odd))).toEqual(odd);
  });

  it('also reads JSON, base64 of JSON and a link that carries the plan', () => {
    const json = JSON.stringify(plan);
    expect(decodePlan(json)).toEqual(plan);
    const b64 = btoa(json);
    expect(decodePlan(b64)).toEqual(plan);
    expect(decodePlan(b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''))).toEqual(plan);
    expect(decodePlan(`https://example.org/meter?x=1&plan=${encodeURIComponent(encodePlan(plan))}`)).toEqual(plan);
    expect(decodePlan(`https://example.org/meter#plan=${encodePlan(plan)}`)).toEqual(plan);
  });

  it('refuses text that is not a plan', () => {
    expect(() => decodePlan('hp2~zz~normal')).toThrow();
    expect(() => decodePlan('hp2~zz~~normal~12x')).toThrow(/segment/);
    expect(() => decodePlan('{"totalSeconds":10}')).toThrow(/not a plan/);
    expect(() => validatePlan({ totalSeconds: 10, segments: [{ start: 0, end: 5 }] })).toThrow(/segment 0/);
  });

  it('merges neighbouring segments of the same condition into one block', () => {
    const layered: PlanTimeline = {
      totalSeconds: 400,
      segments: [
        { quiet: false, level: 'normal', start: 0, end: 50 },
        { quiet: false, level: 'normal', start: 50, end: 100 },
        { quiet: true, level: 'night', start: 100, end: 180 },
        { quiet: true, level: 'whisper', start: 180.5, end: 260 },
        { quiet: false, level: 'normal', start: 260, end: 400 },
      ],
    };
    const blocks = planBlocks(layered);
    expect(blocks.map((b) => [b.quiet, b.start, b.end])).toEqual([
      [false, 0, 100],
      [true, 100, 260],
      [false, 260, 400],
    ]);
  });
});
