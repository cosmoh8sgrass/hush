import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeResult, gaussianFrom, makeTestPlan, seededRandom, summariseNight, syntheticRecording } from '@u1-hush/acoustics';
import { NO_CONDITIONS } from './conditions';
import { abOutcome, compareOutcome } from './outcome';
import { formLevel, nightText, RESULT_FORM_URL, resultText } from './send';

const made = makeTestPlan({ blocks: 14, seed: 5 });
const heard = (level: string) => {
  const plan = { ...made, segments: made.segments.map((s) => (s.quiet ? { ...s, level } : s)) };
  return abOutcome({ ...syntheticRecording({ plan, offsetSeconds: 20, stretch: 1, normalDb: -40, quietDb: -46, noiseDb: 1, seed: 3 }), processor: 'worklet', sync: [{ planSeconds: 0, recordingSeconds: 20 }] }, plan);
};
/** The project's own form, which the page sends owners to. */
const form = readFileSync(new URL('../../../../.github/ISSUE_TEMPLATE/noise-result.yml', import.meta.url), 'utf8');

describe('the text to post', () => {
  it('holds the result, what was said, what was not, and a code that still reads back', () => {
    const outcome = heard('night');
    const text = resultText(outcome, { ...NO_CONDITIONS, placement: 'on the shelf', cover: 'on', notes: 'window open' });
    expect(text).toMatch(/Phone was: on the shelf\nTop cover: on\nNotes: window open\nNot said: what the printer stood on, firmware, vibration compensation, phone\nResult code: hr1~/);
    expect(text).toContain(`Quiet minus normal: ${outcome.verdict.figure!.quietMinusNormalDb.toFixed(1)} dB`);
    expect(decodeResult(text).difference!.db).toBeCloseTo(outcome.verdict.figure!.quietMinusNormalDb, 2);
  });

  it('names a field and a level that the form has', () => {
    expect(form).toContain('label: Result from the meter');
    const options = /label: Level\n\s+options: \[([^\]]+)\]/.exec(form.replace(/\r/g, ''))![1]!.split(', ');
    for (const level of ['evening', 'night', 'silent', '200 mm/s']) expect(options).toContain(formLevel(heard(level)));
    expect(formLevel(heard('200 mm/s'))).toBe('A custom level');
    const short = heard('night').recordings[0]!;
    expect(formLevel(compareOutcome({ ...short, plan: undefined }, { ...short, plan: undefined }, null))).toBeNull();
  });

  it('opens the form without the result in its address, which would already have sent it', () => {
    expect(RESULT_FORM_URL).toMatch(/\/issues\/new\?template=noise-result\.yml$/);
  });

  it('tells a night in words, with nothing that reads as a true sound level', () => {
    const g = gaussianFrom(seededRandom(1));
    const levels = Float32Array.from({ length: 3600 * 8 }, (_, i) => (i > 14000 && i < 14040 ? -40 : -60) + 0.5 * g());
    const recording = { ...syntheticRecording({ plan: made, offsetSeconds: 0, stretch: 1, normalDb: -40, quietDb: -40, noiseDb: 1, durationSeconds: 60 }), levels, startedAt: '2026-12-20T20:00:00Z' };
    const text = nightText(summariseNight(recording), recording, NO_CONDITIONS);
    expect(text).toMatch(/Loudest at \d\d:\d\d: 2\d dB above the quietest part/);
    expect(text).toMatch(/\n\d\d:\d\d: For 5 s.*, 2\d dB above the quiet\n/);
    expect(text).toContain('from an uncalibrated phone');
    expect(text).not.toMatch(/dBFS|dB\(A\)/);
  });
});
