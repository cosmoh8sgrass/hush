import { beforeAll, describe, expect, it } from 'vitest';
import { analyzeAB, frameLevels, kindsOfConditions, leq, makeTestPlan, printerSound, soundKinds, speedsOfTone, StreamAnalyzer, summariseNight, syntheticRecording, type LevelTrace, type PrinterSound } from '../src/index.js';

const FS = 16_000;

const energy = (part: Float32Array): number => Math.pow(10, leq(frameLevels(part, FS)) / 10);

function heard(sound: PrinterSound): LevelTrace {
  const analyzer = new StreamAnalyzer(FS);
  analyzer.push(sound.fan.map((v, i) => v + sound.motor[i]! + sound.knocks[i]!));
  return analyzer.toTrace();
}

describe('soundKinds', () => {
  const sound = printerSound({ sampleRate: FS, seconds: 75, fanRms: 0.01, motorRms: 0.012, speed: 250, stopEvery: 12, knocksPerMinute: 12, knockPeak: 0.25, seed: 3 });
  let trace: LevelTrace;
  beforeAll(() => {
    trace = heard(sound);
  });

  it('gives fan, motors and knocks their share of a sound that has all three', () => {
    const [fan, motor, knocks] = [energy(sound.fan), energy(sound.motor), energy(sound.knocks)];
    const all = fan + motor + knocks;
    const { shares } = soundKinds(trace)!;
    // Each is a real part of the sound, so that none can be right by being nothing.
    expect(Math.min(fan, motor, knocks) / all).toBeGreaterThan(0.1);
    expect(Math.abs(shares.steady - fan / all)).toBeLessThan(0.08);
    expect(Math.abs(shares.movement - motor / all)).toBeLessThan(0.08);
    expect(Math.abs(shares.knocks - knocks / all)).toBeLessThan(0.08);
    expect(shares.steady + shares.movement + shares.knocks).toBeCloseTo(1, 9);
  });

  it('finds the pitch of the motors, and the speeds that make it', () => {
    const { tone } = soundKinds(trace)!;
    const [slowest, fastest] = speedsOfTone(tone!.fromHz, tone!.toHz);
    expect(slowest).toBeLessThanOrEqual(250);
    expect(fastest).toBeGreaterThanOrEqual(250);
    expect(tone!.toHz).toBeLessThan(1.05 * 5 * Math.SQRT2 * 250);
  });

  it('looks only at the seconds it is given, and at no fewer than a minute of them', () => {
    expect(soundKinds(trace, (t) => t < 65)!.seconds).toBe(65);
    expect(soundKinds(trace, (t) => t < 30)).toBeNull();
    expect(soundKinds({ ...trace, bands: undefined })).toBeNull();
  });
});

describe('kindsOfConditions', () => {
  it('keeps the normal and the quiet blocks apart', () => {
    const plan = makeTestPlan({ blocks: 8, seed: 5 });
    const recording = syntheticRecording({ plan, offsetSeconds: 0, stretch: 1, normalDb: -35, quietDb: -45, noiseDb: 0.5, thumpsPerMinute: { normal: 0, quiet: 20 }, thumpRiseDb: 15, seed: 2 });
    recording.sync = [{ planSeconds: 0, recordingSeconds: 0 }];
    const kinds = kindsOfConditions(recording, analyzeAB(recording, plan))!;
    expect(kinds.normal.leqDb).toBeCloseTo(-35, 0);
    expect(kinds.normal.shares.knocks).toBeLessThan(0.01);
    expect(kinds.quiet.shares.knocks).toBeGreaterThan(0.3);
  });
});

describe('the sound of a loud moment in the night', () => {
  const night = (loud: (levels: Float32Array, hz: Float32Array) => void) => {
    const levels = new Float32Array(1200 * 8).fill(-60);
    const frequencyHz = new Float32Array(1200).fill(NaN);
    loud(levels, frequencyHz);
    return summariseNight({ frameSeconds: 0.125, levels, tones: { frameSeconds: 1, frequencyHz, prominenceDb: new Float32Array(1200).fill(12) } }).moments.map((m) => m.sound);
  };

  it('is a knock when it is gone at once, a tone when one stands out in it, and noise otherwise', () => {
    expect(night((l) => l.fill(-30, 600 * 8 + 2, 600 * 8 + 4))).toEqual([{ kind: 'knock' }]);
    expect(night((l) => l.fill(-30, 600 * 8, 620 * 8))).toEqual([{ kind: 'noise' }]);
    expect(
      night((l, hz) => {
        l.fill(-30, 600 * 8, 620 * 8);
        hz.fill(1300, 602, 620);
      }),
    ).toEqual([{ kind: 'tone', hz: 1300 }]);
  });
});
