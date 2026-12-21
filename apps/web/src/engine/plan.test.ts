import { describe, expect, it } from 'vitest';
import { planTotals, segmentAt, type PlanTimeline } from './plan';

const AB_PLAN: PlanTimeline = {
  totalSeconds: 1500,
  segments: [
    { quiet: false, level: 'normal', start: 0, end: 720 },
    { quiet: true, level: 'night', start: 720, end: 1020 },
    { quiet: false, level: 'normal', start: 1020, end: 1320 },
    { quiet: true, level: 'night', start: 1320, end: 1470 },
    { quiet: false, level: 'normal', start: 1470, end: 1500 },
  ],
};

describe('segmentAt', () => {
  it('finds the running segment, with the end exclusive', () => {
    expect(segmentAt(AB_PLAN, 0)?.index).toBe(0);
    expect(segmentAt(AB_PLAN, 719.9)?.segment.level).toBe('normal');
    expect(segmentAt(AB_PLAN, 720)?.segment.level).toBe('night');
    expect(segmentAt(AB_PLAN, 1499)?.index).toBe(4);
  });

  it('returns null before the start and after the end', () => {
    expect(segmentAt(AB_PLAN, -1)).toBeNull();
    expect(segmentAt(AB_PLAN, 1500)).toBeNull();
  });
});

describe('planTotals', () => {
  it('adds up quiet and normal time separately', () => {
    expect(planTotals(AB_PLAN)).toEqual({ quiet: 450, normal: 1050 });
  });
});
