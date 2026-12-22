import { describe, expect, it } from 'vitest';
import {
  analyzeAB,
  assessSteps,
  CLIP_THRESHOLD,
  compareTwoRecordings,
  decodeResult,
  encodeResult,
  exportRecording,
  frameLevels,
  gaussianFrom,
  importRecording,
  interpretTrackSettings,
  judge,
  makeTestPlan,
  readStepTest,
  recordingFromCsv,
  recordingToCsv,
  seededRandom,
  shareResult,
  STEP_DB,
  STEP_TEST_SECONDS,
  stepTestSound,
  summarise,
  syntheticRecording,
  type Recording,
  type StepTest,
} from '../src/index.js';

const RATE = 16000;
const SOUND = stepTestSound(RATE);

/** What the microphone gets: the sound, late and softer, in a room with its own noise, then through whatever the phone does to it. */
function hear(o: { lateSeconds?: number; pathDb?: number; roomDb?: number; phone?: (x: number) => number }): Float32Array {
  const { lateSeconds = 0.4, pathDb = -15, roomDb = -75, phone = (x) => x } = o;
  const g = gaussianFrom(seededRandom(3));
  const path = Math.pow(10, pathDb / 20);
  const room = Math.pow(10, roomDb / 20);
  const late = Math.round(lateSeconds * RATE);
  const out = new Float32Array(SOUND.length + late + RATE);
  for (let i = 0; i < out.length; i++) out[i] = phone(path * (SOUND[i - late] ?? 0) + room * g());
  return out;
}

function test(pcm: Float32Array) {
  const clipped = pcm.reduce((n, x) => (Math.abs(x) >= CLIP_THRESHOLD ? n + 1 : n), 0);
  return assessSteps(frameLevels(pcm, RATE, 0.125), 0.125, clipped);
}

/** Gain control that follows the level with a time constant, towards one loudness, and lifts at most by so much. */
function gainControl(seconds: number, strength = 1, most = 10): (x: number) => number {
  let level = 1e-6;
  const k = 1 - Math.exp(-1 / (seconds * RATE));
  return (x) => {
    level += k * (x * x - level);
    return x * Math.min(most, Math.pow(1e-3 / Math.max(level, 1e-12), 0.5 * strength));
  };
}

describe('the step the phone plays to itself', () => {
  it('is as long as it says, in the middle of the range, and steps by what it says', () => {
    expect(SOUND.length / RATE).toBe(STEP_TEST_SECONDS);
    expect(SOUND.reduce((top, v) => Math.max(top, Math.abs(v)), 0)).toBeLessThan(0.5);
    const db = (from: number, to: number): number => 10 * Math.log10(SOUND.subarray(from * RATE, to * RATE).reduce((s, v) => s + v * v, 0) / ((to - from) * RATE));
    expect(db(3, 5) - db(7, 9)).toBeCloseTo(STEP_DB, 0);
    expect(db(0, 1.9)).toBeLessThan(-100);
  });

  it('comes back as it was from a phone that changes nothing, near or far, soon or late', () => {
    for (const o of [{}, { lateSeconds: 2.3, pathDb: -25 }, { lateSeconds: 0, pathDb: 3 }]) {
      const result = test(hear(o));
      expect(result.verdict, JSON.stringify(o)).toBe('true');
      expect(Math.abs(result.heardDb! - STEP_DB)).toBeLessThan(0.6);
    }
  });

  it('shows gain control, whether it acts at once or over twenty seconds', () => {
    for (const seconds of [0.05, 1, 10, 20]) expect(test(hear({ phone: gainControl(seconds) })).verdict, `${seconds} s`).toBe('squeezed');
    // Weaker ones, which take away a half or a quarter of a change. The slower they are, the less of them shows in four seconds.
    for (const [seconds, strength] of [[10, 0.5], [2, 0.25], [0.05, 0.25]] as const) expect(test(hear({ phone: gainControl(seconds, strength) })).verdict, `${seconds} s, ${strength}`).toBe('squeezed');
    // One without a limit lifts the silence as loud as the noise. That reads as not heard, and never as true.
    expect(test(hear({ phone: gainControl(0.05, 1, 1e6) })).verdict).toBe('too-soft');
  });

  it('shows noise suppression that fades a steady noise out', () => {
    let floor = 1e-6;
    let fast = 1e-6;
    const suppress = (x: number): number => {
      fast += (1 - Math.exp(-1 / (0.05 * RATE))) * (x * x - fast);
      floor += (1 - Math.exp(-1 / ((fast > floor ? 3 : 0.3) * RATE))) * (fast - floor);
      return x * Math.max(0.1, 1 - Math.sqrt(floor / Math.max(fast, 1e-9)));
    };
    expect(['cleaned', 'squeezed']).toContain(test(hear({ phone: suppress })).verdict);
  });

  it('does not judge a phone that hardly heard itself, or was overloaded', () => {
    expect(test(hear({ pathDb: -45 }))).toEqual({ verdict: 'too-soft', playedDb: STEP_DB, heardDb: null });
    expect(test(hear({ pathDb: -200 })).verdict).toBe('too-soft');
    expect(test(hear({ pathDb: 16, phone: (x) => Math.max(-1, Math.min(1, x)) })).verdict).toBe('overloaded');
  });
});

describe('a recording from a phone that did the speaker test', () => {
  const plan = makeTestPlan({ blocks: 22, seed: 7 });
  const made = (stepTest: StepTest | undefined, quietDb = -45): Recording => ({
    ...syntheticRecording({ plan, offsetSeconds: 40, stretch: 1.03, normalDb: -40, quietDb, noiseDb: 1, seed: 4 }),
    processor: 'worklet',
    agcActive: 'unknown',
    stepTest,
  });
  const PASSED: StepTest = { verdict: 'true', playedDb: 12, heardDb: 11.8 };
  const SQUEEZED: StepTest = { verdict: 'squeezed', playedDb: 12, heardDb: 7.3 };
  const CLEANED: StepTest = { verdict: 'cleaned', playedDb: 12, heardDb: 15.1 };

  it('keeps the answer in both files, and takes nothing else for one', () => {
    const recording = made(SQUEEZED);
    expect(importRecording(exportRecording(recording)).stepTest).toEqual(SQUEEZED);
    expect(recordingFromCsv(recordingToCsv(recording)).stepTest).toEqual(SQUEEZED);
    expect(importRecording(exportRecording(made(undefined))).stepTest).toBeUndefined();
    for (const junk of [null, 'true', {}, { verdict: 'fine', playedDb: 12, heardDb: 12 }, { verdict: 'true' }]) expect(readStepTest(junk)).toBeUndefined();
  });

  it('gives no figure when the phone heard the step in the wrong size, and says so in the code', () => {
    for (const failed of [SQUEEZED, CLEANED]) {
      const recording = made(failed);
      const result = analyzeAB(recording, plan);
      const verdict = judge(result, [recording]);
      expect(verdict).toMatchObject({ trust: 'none', figure: null, blockers: ['step-wrong'] });
      expect(decodeResult(encodeResult(shareResult({ result, verdict, recordings: [recording], hushVersion: '1.2.3' }))).reasons).toContain('step-wrong');
    }
    // One of two prints is enough to spoil the comparison of both.
    const [a, b] = [made(PASSED), made(SQUEEZED)];
    expect(judge(compareTwoRecordings(a, b, { backgroundDb: -80 }), [a, b]).blockers).toContain('step-wrong');
    const same = made(SQUEEZED, -40);
    expect(judge(analyzeAB(same, plan), [same]).blockers).toEqual(['not-aligned', 'step-wrong']);
  });

  it('answers for a browser that does not say whether gain control was off', () => {
    const doubt = /did not say whether automatic gain control was off/;
    const open = summarise(analyzeAB(made(undefined), plan));
    expect(open.cautions.join(' ')).toMatch(doubt);
    const answered = summarise(analyzeAB(made(PASSED), plan));
    expect(answered.cautions).toEqual([]);
    expect(answered.notes.join(' ')).toContain('heard a step of 12 dB from its own speaker as 11.8 dB');
    // A test in which the phone did not hear itself leaves the doubt where it was.
    expect(summarise(analyzeAB(made({ verdict: 'too-soft', playedDb: 12, heardDb: null }), plan)).cautions.join(' ')).toMatch(doubt);

    expect(interpretTrackSettings({}, PASSED).warnings).toEqual([]);
    expect(interpretTrackSettings({}, SQUEEZED).warnings).toHaveLength(2);
    expect(interpretTrackSettings({ autoGainControl: true }, PASSED).warnings).toHaveLength(1);
  });
});
