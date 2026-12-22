import { describe, expect, it } from 'vitest';
import { exportRecording, importRecording, joinRecordings, makeTestPlan, sliceRecording, syntheticRecording, type Recording } from '../src/index.js';

function recording(): Recording {
  const plan = makeTestPlan({ blocks: 4, seed: 2 });
  const made = syntheticRecording({ plan, offsetSeconds: 20, stretch: 1, normalDb: -40, quietDb: -46, noiseDb: 1, thumpsPerMinute: { normal: 6, quiet: 2 }, seed: 3 });
  const seconds = Math.floor(made.levels.length / 8);
  made.tones = { frameSeconds: 1, frequencyHz: Float32Array.from({ length: seconds }, (_, i) => 1000 + i), prominenceDb: new Float32Array(seconds).fill(12) };
  const r = importRecording(exportRecording(made));
  r.levels.fill(NaN, 800, 960);
  r.gaps = [{ atSeconds: 100, seconds: 20 }];
  r.clippedSeconds = [50, 200];
  r.clippedSamples = 9;
  r.sync = [{ planSeconds: 0, recordingSeconds: 20 }];
  r.moves = [{ atSeconds: 70, seconds: 4 }];
  return r;
}

describe('slices of a recording', () => {
  it('join to the recording they came from, whatever order they come back in', () => {
    const whole = recording();
    const seconds = Math.floor(whole.levels.length * whole.frameSeconds);
    const cuts = [0, 60, 110, 240, seconds];
    const parts = cuts.slice(1).map((to, i) => importRecording(exportRecording(sliceRecording(whole, cuts[i]!, to))));
    const joined = joinRecordings([parts[2]!, parts[0]!, parts[3]!, parts[1]!]);
    expect(joined.startedAt).toBe(whole.startedAt);
    expect(joined.levels).toEqual(whole.levels.subarray(0, seconds * 8));
    expect(joined.bands!.levels).toEqual(whole.bands!.levels.subarray(0, seconds * 24));
    expect(joined.tones!.frequencyHz).toEqual(whole.tones!.frequencyHz.subarray(0, seconds));
    expect(joined.clippedSeconds).toEqual([50, 200]);
    expect(joined.sync).toEqual(whole.sync);
    expect(joined.moves).toEqual(whole.moves);
    expect(joined.gaps.reduce((t, g) => t + g.seconds, 0)).toBe(20);
  });

  it('leaves a gap where the phone was not listening, on the clock of the wall', () => {
    const whole = recording();
    const joined = joinRecordings([sliceRecording(whole, 0, 60), sliceRecording(whole, 150, 200)]);
    expect(joined.durationSeconds).toBe(200);
    expect(joined.levels.subarray(150 * 8)).toEqual(whole.levels.subarray(150 * 8, 200 * 8));
    expect(joined.levels.subarray(60 * 8, 150 * 8).every((v) => v !== v)).toBe(true);
    expect(joined.gaps).toEqual([{ atSeconds: 60, seconds: 90 }]);
  });

  it('does not say that the phone lay still when one of the pieces could not tell', () => {
    const whole = recording();
    expect(joinRecordings([{ ...sliceRecording(whole, 0, 60), moves: undefined }, sliceRecording(whole, 60, 200)]).moves).toBeUndefined();
  });

  it('does not claim gain control was off when one of the pieces could not say', () => {
    const whole = recording();
    const a = { ...sliceRecording(whole, 0, 60), agcActive: false as const };
    const b = { ...sliceRecording(whole, 60, 120), agcActive: 'unknown' as const };
    expect(joinRecordings([a, b]).agcActive).toBe('unknown');
    expect(joinRecordings([a, { ...b, agcActive: true }]).agcActive).toBe(true);
  });
});
