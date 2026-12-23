import { describe, expect, it } from 'vitest';
import { decodeResult, makeTestPlan, syntheticRecording, type PlanTimeline } from '@u1-hush/acoustics';
import { NO_CONDITIONS } from './conditions';
import { levelsHeadline, levelsSentences } from './levelwords';
import { abOutcome, type Outcome } from './outcome';
import { pictureOf } from './picture';
import { formLevel } from './send';
import { copyText, headline } from './words';

const LEVELS = ['evening', 'night', 'silent'];

/** Quiet blocks at the three levels in turn, as Hush makes them. */
const plan: PlanTimeline = (() => {
  const made = makeTestPlan({ blocks: 36, seed: 7 });
  let quiet = 0;
  return { ...made, segments: made.segments.map((s) => (s.quiet ? { ...s, level: ['silent', 'night', 'evening', 'night', 'evening', 'silent'][quiet++ % 6]! } : s)) };
})();

function heard(quieterBy: Record<string, number>): Outcome {
  const r = syntheticRecording({ plan, offsetSeconds: 40, stretch: 1, normalDb: -40, quietDb: -45, quietDbOf: (level) => -40 - quieterBy[level]!, backgroundDb: -65, noiseDb: 1, seed: 9 });
  r.processor = 'worklet';
  r.sync = [{ planSeconds: plan.firstLayerSeconds!, recordingSeconds: 40 + plan.firstLayerSeconds! }];
  return abOutcome(r, plan);
}

describe('a print that tried three levels', () => {
  it('names the level that is enough, and says what the next one would still bring', () => {
    const outcome = heard({ evening: 2, night: 6, silent: 6 });
    expect(headline(outcome)).toBe('Night is enough');
    expect(levelsSentences(outcome.levels!)).toHaveLength(1);
    expect(levelsSentences(outcome.levels!)[0]).toMatch(/^Silent takes longer/);
  });

  it('sends nobody to a slower level that was not shown to help, and says so when no level did', () => {
    expect(levelsHeadline(heard({ evening: 2, night: 5, silent: 10 }).levels!)).toBe('Silent is worth it');
    const none = heard({ evening: 0, night: 0, silent: 0 });
    // Whether this counts as a figure at all is the analysis' decision; if it does, no level may be recommended.
    if (none.levels) expect(levelsHeadline(none.levels)).toBe('No level was clearly quieter');
    else expect(none.verdict.figure).toBeNull();
  });

  it('is told apart from an ordinary test in the text, the code, the form and the picture', () => {
    const outcome = heard({ evening: 2, night: 6, silent: 6 });
    const text = copyText(outcome);
    expect(text).toMatch(/^[\x20-\x7e\n]+$/);
    expect(text).toContain('Quiet side: evening, night, silent');
    for (const name of ['Evening', 'Night', 'Silent']) expect(text).toMatch(new RegExp(`${name} minus normal: -\\d+\\.\\d dB \\(-\\d+\\.\\d+ to -\\d+\\.\\d+\\) from 6 blocks`));
    expect(decodeResult(text).plan!.quietLevel).toBe(LEVELS.join('+'));
    expect(formLevel(outcome)).toBe('All three in one print');
    const bars = pictureOf(outcome, NO_CONDITIONS).blocks.find((block) => block.kind === 'levels');
    expect(bars?.bars.map(({ name, enough }) => [name, enough])).toEqual([['Evening', false], ['Night', true], ['Silent', false]]);
  });
});
