import { describe, expect, it } from 'vitest';
import { assessCheck, decodeResult, exportRecording, importRecording, makeTestPlan, planOfStretches, syntheticRecording, type Recording } from '@u1-hush/acoustics';
import { abOutcome } from './outcome';
import { sampleOutcome } from './sample';
import { blockerText, checkAdvice, copyText, roomText, trustSentence } from './words';

const plan = makeTestPlan({ blocks: 22, seed: 7 });

function phoneRecording(quietDb: number): Recording {
  const r = syntheticRecording({ plan, offsetSeconds: 40, stretch: 1.04, normalDb: -40, quietDb, backgroundDb: -62, noiseDb: 1, seed: 9 });
  // As a phone would have recorded it, so the result is not marked simulated.
  r.processor = 'worklet';
  return r;
}

describe('copy text', () => {
  it('states the figure and carries a code that reads back to the same figure', () => {
    const outcome = abOutcome(phoneRecording(-45), plan);
    expect(outcome.verdict.trust).toBe('solid');
    const text = copyText(outcome);
    const figure = outcome.verdict.figure!;
    expect(text).toContain(`Quiet minus normal: ${figure.quietMinusNormalDb.toFixed(1)} dB`);
    expect(text).not.toContain('SIMULATED');
    expect(text).toMatch(/^[\x20-\x7e\n]+$/);
    const back = decodeResult(text);
    expect(back.trust).toBe('solid');
    expect(back.difference!.db).toBeCloseTo(figure.quietMinusNormalDb, 2);
    expect(back.capture.source).toBe('worklet');
  });

  it('says "cannot tell" and gives no figure when there was no difference to find', () => {
    const outcome = abOutcome(phoneRecording(-40), plan);
    expect(outcome.verdict.figure).toBeNull();
    const text = copyText(outcome);
    expect(text).toContain('Quiet minus normal: cannot tell');
    expect(text).toContain('plan not found in the sound');
    expect(text).not.toMatch(/-?\d+\.\d dB \(95%/);
    expect(decodeResult(text).trust).toBe('none');
  });

  it('shows a measured figure in the sample, marked as simulated in the text and in the code', () => {
    const sample = sampleOutcome();
    expect(sample.verdict.trust).toBe('solid');
    expect(sample.simulated).toBe(true);
    expect(copyText(sample).startsWith('SIMULATED RECORDING. NOT A PRINTER.')).toBe(true);
    expect(decodeResult(sample.code).capture.source).toBe('not-microphone');
  });
});

describe('what the result says about the phone and the room', () => {
  it('names the step the phone got wrong instead of a figure', () => {
    const outcome = abOutcome({ ...phoneRecording(-45), stepTest: { verdict: 'squeezed', playedDb: 12, heardDb: 7.31 } }, plan);
    expect(outcome.verdict.figure).toBeNull();
    expect(outcome.verdict.blockers.map((b) => blockerText(b, outcome))).toEqual([expect.stringContaining('heard a step of 12 dB as 7.3 dB')]);
    expect(copyText(outcome)).toContain('Speaker test: 12 dB step heard as 7.3 dB');
  });

  it('says how far printing stood above the room, and when quiet printing hardly did', () => {
    expect(roomText(abOutcome(phoneRecording(-45), plan))).toMatch(/dBFS\(A\); normal printing 2\d dB above it, quiet 1\d dB above it$/);
    expect(roomText(abOutcome({ ...phoneRecording(-45), backgroundDb: -47 }, plan))).toMatch(/quiet hardly above it$/);
  });
});

describe('a quick test', () => {
  it('is named as one, with stretches instead of blocks and no print timing', () => {
    const byHand = makeTestPlan({ blocks: 8, minSeconds: 40, maxSeconds: 41, leadSeconds: 0, seed: 3 });
    const r = syntheticRecording({ plan: byHand, offsetSeconds: 0, stretch: 1, normalDb: -40, quietDb: -46, noiseDb: 1, seed: 4 });
    const { plan: hand, sync } = planOfStretches(byHand.segments, '200 mm/s');
    const outcome = abOutcome({ ...r, processor: 'worklet', plan: hand, sync }, hand);
    expect(outcome.verdict.figure!.quietMinusNormalDb).toBeLessThan(-5);
    const text = copyText(outcome);
    expect(text).toContain('Hush noise meter result (quick test)');
    expect(text).toContain('Stretches used: 4 normal, 4 quiet');
    expect(text).toContain('Quiet side: 200 mm/s');
    expect(text).not.toMatch(/tapped|found in the sound/);
    expect(trustSentence(outcome)).toContain('The printer was switched back and forth during one print');
    expect(decodeResult(text).plan!.byHand).toBe(true);
  });
});

describe('a saved recording', () => {
  it('opens again to the result the owner was shown', () => {
    for (let seed = 1; seed <= 5; seed++) {
      const r = syntheticRecording({ plan, offsetSeconds: 40, stretch: 1, normalDb: -40, quietDb: -45, backgroundDb: -62, noiseDb: 1, seed });
      r.sync = [{ planSeconds: plan.firstLayerSeconds!, recordingSeconds: 40 + plan.firstLayerSeconds! + seed / 7 }];
      const shown = abOutcome(r, plan);
      const reopened = abOutcome(importRecording(exportRecording(shown.recordings[0]!)), plan);
      expect(shown.verdict.figure).not.toBeNull();
      expect(reopened.verdict.figure, `seed ${seed}`).toEqual(shown.verdict.figure);
    }
  });
});

describe('checkAdvice', () => {
  const base = {
    sampleRate: 48000,
    requested: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    processor: 'worklet',
    seconds: 5,
    levelDb: -55,
    loudDb: -53,
    floorDb: -60,
    peak: 0.05,
    clippedSamples: 0,
  };

  it('is ready when the browser confirms processing off and the level is sound', () => {
    const advice = checkAdvice(assessCheck({ ...base, granted: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }));
    expect(advice).toEqual({ ready: true, problems: [], notes: [] });
  });

  const off = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

  it('says what to do about a phone too close, a room that is not still and a shelf that shakes', () => {
    const near = checkAdvice(assessCheck({ ...base, granted: off, peak: 0.5 }));
    expect(near.ready).toBe(true);
    expect(near.notes).toEqual([expect.stringMatching(/within 6 dB of what this microphone can take.*further from the printer/)]);
    expect(checkAdvice(assessCheck({ ...base, granted: off, loudDb: -42 })).notes).toEqual([expect.stringMatching(/up and down by 18 dB.*quieter moment/)]);
    expect(checkAdvice(assessCheck({ ...base, granted: off }), 0.3).notes).toEqual([expect.stringMatching(/does not lie still/)]);
    expect(checkAdvice(assessCheck({ ...base, granted: off }), 0.09).notes).toEqual([]);
  });

  it('speaks of no headroom when the microphone is silent or already overloaded', () => {
    expect(checkAdvice(assessCheck({ ...base, granted: off, peak: 0, levelDb: -200, loudDb: -200, floorDb: -200 })).notes).toEqual([]);
    expect(checkAdvice(assessCheck({ ...base, granted: off, peak: 1, clippedSamples: 9 })).notes).toEqual([]);
  });

  it('is not ready when gain control stays on, though the signal itself is usable', () => {
    const check = assessCheck({ ...base, granted: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
    expect(check.usable).toBe(true);
    const advice = checkAdvice(check);
    expect(advice.ready).toBe(false);
    expect(advice.problems.join(' ')).toContain('automatic gain control');
  });

  it('tells the owner when the browser does not say whether gain control is off', () => {
    const advice = checkAdvice(assessCheck({ ...base, granted: {} }));
    expect(advice.ready).toBe(true);
    expect(advice.notes.join(' ')).toContain('does not say whether automatic gain control is off');
  });

  it('goes by the speaker test where the browser says nothing, and against the browser where the phone failed it', () => {
    const passed = { verdict: 'true', playedDb: 12, heardDb: 11.9 } as const;
    expect(checkAdvice(assessCheck({ ...base, granted: {} }), null, passed)).toEqual({ ready: true, problems: [], notes: [] });
    const failed = checkAdvice(assessCheck({ ...base, granted: off }), null, { verdict: 'squeezed', playedDb: 12, heardDb: 6 });
    expect(failed.ready).toBe(false);
    expect(failed.problems).toEqual([expect.stringMatching(/changes loud and quiet.*a step of 12 dB as 6\.0 dB/)]);
  });
});
