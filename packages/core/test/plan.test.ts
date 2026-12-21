import { describe, expect, it } from 'vitest';
import { hush } from '../src/hush.js';
import { planTimeline } from '../src/plan.js';
import { crossingFile, fakeSim } from './fixtures.js';

const IST = 330;
const at9pm = { startAt: Date.UTC(2026, 11, 21, 15, 30), utcOffsetMinutes: IST };
const sim = () => fakeSim({ scale: 3000, lead: 300, tail: 20 });

describe('planTimeline', () => {
  it('lists when the print is quiet, with the start block as normal and the end block quiet after a quiet last layer', () => {
    const { report } = hush(crossingFile(12).bytes, { level: 'night', ...at9pm, quietHours: [{ start: '22:00', end: '07:00' }] }, sim());
    // Four sliced layers of 600 s after a 300 s start block, eight Night layers of 1500 s, a 20 s end block run quiet too.
    expect(report.endQuiet).toBe(true);
    expect(planTimeline(report)).toEqual({
      totalSeconds: 14720,
      segments: [
        { quiet: false, level: 'normal', start: 0, end: 2700 },
        { quiet: true, level: 'night', start: 2700, end: 14720 },
      ],
    });
  });

  it('is one normal segment for a print that was not changed', () => {
    const { report } = hush(crossingFile(3).bytes, { level: 'night', ...at9pm, quietHours: [{ start: '02:00', end: '03:00' }] }, sim());
    expect(planTimeline(report)).toEqual({ totalSeconds: 2120, segments: [{ quiet: false, level: 'normal', start: 0, end: 2120 }] });
  });

  it('has one segment per block of an A/B test', () => {
    const { report } = hush(crossingFile(12).bytes, { level: 'night', ...at9pm, abTest: true }, sim());
    const timeline = planTimeline(report);
    // Layers of 600 s and 1500 s quiet: two lead layers and five layers as sliced, then five
    // quiet layers. The last block is quiet, and the end block with it.
    expect(timeline).toEqual({
      totalSeconds: 12020,
      segments: [
        { quiet: false, level: 'normal', start: 0, end: 4500 },
        { quiet: true, level: 'night', start: 4500, end: 12020 },
      ],
    });
  });
});
