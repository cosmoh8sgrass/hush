import type { PlanTimeline } from '@u1-hush/acoustics';
import { describe, expect, it } from 'vitest';
import { momentOf, startFromFirstLayer } from './follow';

const MIN = 60_000;
const START = Date.UTC(2026, 11, 22, 21, 0);
const plan: PlanTimeline = {
  totalSeconds: 10 * 3600 + 30,
  firstLayerSeconds: 420,
  segments: [
    { quiet: false, level: 'normal', start: 420, end: 3600 },
    { quiet: true, level: 'night', start: 3600, end: 7200 },
    { quiet: true, level: 'silent', start: 7200, end: 9 * 3600 },
    { quiet: false, level: 'normal', start: 9 * 3600, end: 10 * 3600 },
  ],
};
const at = (minutes: number) => momentOf(plan, START, START + minutes * MIN);

describe('a followed print', () => {
  it('says when the noise next changes, from before the start to after the end', () => {
    const doneAt = START + plan.totalSeconds * 1000;
    expect(at(-5)).toEqual({ phase: 'before', level: 'normal', nextAt: START + 60 * MIN, nextLevel: 'night', doneAt });
    expect(at(30)).toEqual({ phase: 'normal', level: 'normal', nextAt: START + 60 * MIN, nextLevel: 'night', doneAt });
    // Night turns into Silent, which is no reason to look up.
    expect(at(61)).toEqual({ phase: 'quiet', level: 'night', nextAt: START + 540 * MIN, nextLevel: 'normal', doneAt });
    expect(at(121)).toMatchObject({ phase: 'quiet', level: 'silent', nextAt: START + 540 * MIN });
    expect(at(541)).toEqual({ phase: 'normal', level: 'normal', nextAt: null, nextLevel: null, doneAt });
    expect(at(601)).toMatchObject({ phase: 'done' });
  });

  it('stays quiet to the end when its last layer is quiet, whatever the printer does while it parks', () => {
    const night: PlanTimeline = { ...plan, segments: plan.segments.slice(0, 3) };
    expect(momentOf(night, START, START + 200 * MIN)).toMatchObject({ phase: 'quiet', nextAt: null, nextLevel: null });
  });

  it('is put right by a tap at the first layer', () => {
    const now = START + 9 * MIN;
    expect(startFromFirstLayer(plan, now)).toBe(START + 2 * MIN);
  });
});
