import { describe, expect, it } from 'vitest';
import { makeTestPlan, planOfStretches, summariseNight, syntheticRecording } from '@u1-hush/acoustics';
import { NO_CONDITIONS, type Conditions } from './conditions';
import { abOutcome, compareOutcome } from './outcome';
import { axisFor, pictureOf, pictureOfNight, type Picture } from './picture';
import { sampleOutcome } from './sample';

const words = (picture: Picture): string => JSON.stringify(picture.blocks);
const kinds = (picture: Picture): string[] => picture.blocks.map((b) => b.kind);
const said: Conditions = { ...NO_CONDITIONS, placement: 'on a chair, 2 m', cover: 'off' };

describe('the picture of a result', () => {
  const outcome = sampleOutcome();

  it('carries the figure, its interval, what was said and what was not', () => {
    const picture = pictureOf(outcome, said);
    const { quietMinusNormalDb, ci95 } = outcome.verdict.figure!;
    expect(picture.blocks).toContainEqual(expect.objectContaining({ kind: 'figure', value: `\u2212${(-quietMinusNormalDb).toFixed(1)} dB`, note: `95 % interval: \u2212${(-ci95[0]).toFixed(1)} to \u2212${(-ci95[1]).toFixed(1)} dB` }));
    expect(words(picture)).toContain('on a chair, 2 m');
    expect(words(picture)).toMatch(/Not said: what the printer stood on, firmware, vibration compensation, phone\./);
    expect(words(picture)).toContain(outcome.code);
    expect(words(picture)).toMatch(/uncalibrated phone/);
  });

  it('lists every reservation the page lists, because the picture travels without the page', () => {
    const plan = makeTestPlan({ blocks: 14, seed: 5 });
    const made = syntheticRecording({ plan, offsetSeconds: 20, stretch: 1, normalDb: -40, quietDb: -41.2, noiseDb: 1, blockSigmaDb: 0.4, seed: 3 });
    const rough = abOutcome({ ...made, agcActive: 'unknown', plan, sync: [{ planSeconds: 0, recordingSeconds: 20 }] }, plan);
    expect(rough.verdict.trust).toBe('reserved');
    expect(rough.summary.cautions.length).toBeGreaterThan(1);
    expect(pictureOf(rough, said).blocks).toContainEqual({ kind: 'list', title: 'Reservations', items: rough.summary.cautions });
  });

  it('says first of all when it is not a measurement', () => {
    expect(kinds(pictureOf(outcome, said))[0]).toBe('banner');
    const real = { ...outcome, simulated: false };
    expect(kinds(pictureOf(real, said))).not.toContain('banner');
  });

  it('shows no number and no axis when there is no figure', () => {
    const short = syntheticRecording({ plan: makeTestPlan({ blocks: 2 }), offsetSeconds: 0, stretch: 1, normalDb: -40, quietDb: -45, noiseDb: 1, durationSeconds: 30 });
    const picture = pictureOf(compareOutcome(short, short, null), NO_CONDITIONS);
    expect(kinds(picture)).not.toContain('axis');
    expect(words(picture)).toContain('Cannot tell');
    expect(words(picture)).not.toMatch(/\d dB/);
    expect(words(picture)).toMatch(/Two separate prints/);
  });

  it('says that a quick test covers only the minutes listened to', () => {
    const stretches = Array.from({ length: 8 }, (_, i) => ({ quiet: i % 2 === 1, start: 10 + 45 * i, end: 40 + 45 * i }));
    const { plan, sync } = planOfStretches(stretches, 'night');
    const recording = syntheticRecording({ plan, offsetSeconds: 10, stretch: 1, normalDb: -40, quietDb: -46, noiseDb: 1, seed: 3 });
    expect(words(pictureOf(abOutcome({ ...recording, plan, sync }, plan), NO_CONDITIONS))).toMatch(/Only the minutes that were listened to/);
  });

  it('has an axis with zero and the whole interval on it, however wide', () => {
    for (const ci of [[-5.8, -4], [-0.2, 0.3], [1, 3], [-31, 12], [-0.02, 0.01]] as [number, number][]) {
      const { from, to, ticks } = axisFor(ci);
      expect(from).toBeLessThan(Math.min(0, ci[0]));
      expect(to).toBeGreaterThan(Math.max(0, ci[1]));
      expect(ticks).toContain(0);
      expect(ticks.length).toBeGreaterThan(3);
      expect(ticks.length).toBeLessThan(11);
    }
  });
});

describe('the picture of a night', () => {
  it('says that it compares nothing and that the phone heard the whole room', () => {
    const recording = syntheticRecording({ plan: makeTestPlan({ blocks: 4 }), offsetSeconds: 0, stretch: 1, normalDb: -50, quietDb: -50, noiseDb: 1 });
    recording.levels.fill(-20, 300 * 8, 304 * 8);
    const picture = pictureOfNight(summariseNight(recording), recording, NO_CONDITIONS);
    expect(words(picture)).toMatch(/compares nothing/);
    expect(words(picture)).toMatch(/the whole room/);
    expect(picture.blocks.find((b) => b.kind === 'minutes')).toMatchObject({ marks: [{ text: '1' }] });
  });
});
