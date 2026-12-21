import { describe, expect, it } from 'vitest';
import { hush } from '../src/hush.js';
import { planTimeline } from '../src/plan.js';
import { crossingFile, fakeSim } from './fixtures.js';

const IST = 330;
const at9pm = { startAt: Date.UTC(2026, 11, 21, 15, 30), utcOffsetMinutes: IST };
const sim = () => fakeSim({ scale: 3000, lead: 300, tail: 20 });

describe('planTimeline', () => {
  it('lists when the print is quiet, from the first layer on, with the layer each stretch starts at', () => {
    const { report } = hush(crossingFile(12).bytes, { level: 'night', ...at9pm, quietHours: [{ start: '22:00', end: '07:00' }] }, sim());
    // A 300 s start block, four sliced layers of 600 s, eight Night layers of 1500 s, a 20 s end block.
    expect(planTimeline(report)).toEqual({
      totalSeconds: 14720,
      firstLayerSeconds: 300,
      segments: [
        { quiet: false, level: 'normal', start: 300, end: 2700, layer: 1 },
        { quiet: true, level: 'night', start: 2700, end: 14700, layer: 5 },
      ],
    });
  });

  it('is one normal segment for a print that was not changed', () => {
    const { report } = hush(crossingFile(3).bytes, { level: 'night', ...at9pm, quietHours: [{ start: '02:00', end: '03:00' }] }, sim());
    expect(planTimeline(report)).toEqual({
      totalSeconds: 2120,
      firstLayerSeconds: 300,
      segments: [{ quiet: false, level: 'normal', start: 300, end: 2100, layer: 1 }],
    });
  });

  it('has only the blocks of an A/B test: heating, the lead-in layers and the end block are in none', () => {
    const { report } = hush(crossingFile(12).bytes, { level: 'night', ...at9pm, abTest: true }, sim());
    const plan = planTimeline(report);
    const blocks = report.abBlocks ?? [];
    expect(blocks.length).toBeGreaterThanOrEqual(3);
    expect(plan.firstLayerSeconds).toBe(300);
    expect(plan.segments[0]).toMatchObject({ quiet: false, start: 300 + 2 * 600, layer: 3 });
    expect(plan.segments.map((s) => [s.quiet, s.layer])).toEqual(blocks.map((b) => [b.quiet, b.firstLayer + 1]));
    expect(plan.segments[plan.segments.length - 1]?.end).toBe(plan.totalSeconds - 20);
  });
});
