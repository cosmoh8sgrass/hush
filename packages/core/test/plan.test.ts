import { describe, expect, it } from 'vitest';
import { hush } from '../src/hush.js';
import { decodePlan, encodePlan, planTimeline } from '../src/plan.js';
import type { PlanTimeline } from '../src/types.js';
import { crossingFile, fakeSim, only } from './fixtures.js';

const IST = 330;
const at9pm = { startAt: Date.UTC(2026, 11, 21, 15, 30), utcOffsetMinutes: IST };
const sim = () => fakeSim({ scale: 3000, lead: 300, tail: 20 });

describe('planTimeline', () => {
  it('lists when the print is quiet, with the start and end blocks as normal', () => {
    const { report } = hush(crossingFile(12).bytes, { level: 'night', ...at9pm, quietHours: [{ start: '22:00', end: '07:00' }] }, sim());
    // Four sliced layers of 600 s after a 300 s start block, eight Night layers of 1500 s, a 20 s end block.
    expect(planTimeline(report)).toEqual({
      totalSeconds: 14720,
      segments: [
        { quiet: false, level: 'normal', start: 0, end: 2700 },
        { quiet: true, level: 'night', start: 2700, end: 14700 },
        { quiet: false, level: 'normal', start: 14700, end: 14720 },
      ],
    });
  });

  it('is one normal segment for a print that was not changed', () => {
    const { report } = hush(crossingFile(3).bytes, { level: 'night', ...at9pm, quietHours: [{ start: '02:00', end: '03:00' }] }, sim());
    expect(planTimeline(report)).toEqual({ totalSeconds: 2120, segments: [{ quiet: false, level: 'normal', start: 0, end: 2120 }] });
  });

  it('has one segment per block of an A/B test', () => {
    const { report } = hush(crossingFile(10).bytes, { level: 'night', ...at9pm, abTest: { blockSeconds: 900 } }, sim());
    const timeline = planTimeline(report);
    expect(timeline.segments.map((s) => s.level)).toEqual(['normal', 'night', 'normal', 'night', 'normal']);
    expect(timeline.segments[1]).toEqual({ quiet: true, level: 'night', start: 2700, end: 4200 });
    expect(timeline.segments[4]?.end).toBe(timeline.totalSeconds);
  });
});

describe('encodePlan and decodePlan', () => {
  const nightPlan: PlanTimeline = {
    totalSeconds: 14720,
    segments: [
      { quiet: false, level: 'normal', start: 0, end: 2700 },
      { quiet: true, level: 'night', start: 2700, end: 14700 },
      { quiet: false, level: 'normal', start: 14700, end: 14720 },
    ],
  };

  it('writes the levels once and each segment as a level digit and a base-36 length', () => {
    // 2700 is 230, 12000 is 99C and 20 is K in base 36.
    expect(encodePlan(nightPlan)).toBe('H1-0.2-0230.199C.0K');
  });

  it('round-trips', () => {
    expect(decodePlan(encodePlan(nightPlan))).toEqual(nightPlan);
    expect(decodePlan('h1-0.2-0230.199c.0k')).toEqual(nightPlan);
  });

  it('uses only characters that are safe in a URL and compact in a QR code', () => {
    const custom: PlanTimeline = {
      totalSeconds: 500,
      segments: [
        { quiet: true, level: 'My_level-2.5', start: 0, end: 100 },
        { quiet: true, level: 'silent', start: 100, end: 300 },
        { quiet: true, level: 'evening', start: 300, end: 500 },
      ],
    };
    const code = encodePlan(custom);
    expect(code).toMatch(/^[0-9A-Z.-]+$/);
    expect(code).toBe('H1-X4D795F6C6576656C2D322E35.3.1-02S.15K.25K');
    expect(decodePlan(code)).toEqual(custom);
  });

  it('round-trips the plan of a real run with a custom policy', () => {
    const library = { ...only({ travelSpeed: 100 }), id: 'library', label: 'Library' };
    const { report } = hush(crossingFile(6).bytes, { level: library, ...at9pm, abTest: {} }, sim());
    const timeline = planTimeline(report);
    const code = encodePlan(timeline);
    expect(code.startsWith('H1-0.X6C696272617279-')).toBe(true);
    expect(decodePlan(code)).toEqual(timeline);
  });

  it('rounds to whole seconds, drops what rounds to nothing and merges neighbours at the same level', () => {
    const rough: PlanTimeline = {
      totalSeconds: 100.4,
      segments: [
        { quiet: false, level: 'normal', start: 0, end: 10.4 },
        { quiet: false, level: 'normal', start: 10.4, end: 20.2 },
        { quiet: true, level: 'night', start: 20.2, end: 20.4 },
        { quiet: true, level: 'night', start: 20.4, end: 59.6 },
        { quiet: true, level: 'night', start: 59.6, end: 90.5 },
      ],
    };
    expect(decodePlan(encodePlan(rough))).toEqual({
      totalSeconds: 100,
      segments: [
        { quiet: false, level: 'normal', start: 0, end: 20 },
        { quiet: true, level: 'night', start: 20, end: 91 },
        { quiet: false, level: 'normal', start: 91, end: 100 },
      ],
    });
  });

  it('fills a gap between segments as normal', () => {
    const gappy: PlanTimeline = { totalSeconds: 60, segments: [{ quiet: true, level: 'night', start: 10, end: 40 }] };
    expect(decodePlan(encodePlan(gappy)).segments).toEqual([
      { quiet: false, level: 'normal', start: 0, end: 10 },
      { quiet: true, level: 'night', start: 10, end: 40 },
      { quiet: false, level: 'normal', start: 40, end: 60 },
    ]);
  });

  it('stays short enough for a QR code on a long A/B test', () => {
    const segments = [];
    for (let i = 0; i < 120; i++) segments.push({ quiet: i % 2 === 1, level: i % 2 === 1 ? 'night' : 'normal', start: i * 95, end: (i + 1) * 95 });
    const code = encodePlan({ totalSeconds: 120 * 95, segments });
    // A version 15 QR code holds 758 alphanumeric characters at the lowest error correction.
    expect(code.length).toBeLessThan(500);
    expect(decodePlan(code).segments).toHaveLength(120);
  });

  it('encodes an empty plan and reads it back', () => {
    expect(encodePlan({ totalSeconds: 0, segments: [] })).toBe('H1--');
    expect(decodePlan('H1--')).toEqual({ totalSeconds: 0, segments: [] });
  });

  it('refuses a timeline that contradicts itself', () => {
    expect(() => encodePlan({ totalSeconds: 10, segments: [{ quiet: true, level: 'normal', start: 0, end: 10 }] })).toThrow(RangeError);
    expect(() =>
      encodePlan({
        totalSeconds: 20,
        segments: [
          { quiet: true, level: 'night', start: 0, end: 15 },
          { quiet: false, level: 'normal', start: 10, end: 20 },
        ],
      }),
    ).toThrow(/overlap/);
    expect(() => encodePlan({ totalSeconds: 10, segments: [{ quiet: true, level: 'night', start: 5, end: NaN }] })).toThrow(RangeError);
  });

  it('refuses text that is not a plan, and says what is wrong', () => {
    expect(() => decodePlan('')).toThrow(/does not start with "H1-"/);
    expect(() => decodePlan('H2-0-0A')).toThrow(/does not start with "H1-"/);
    expect(() => decodePlan('H1-0')).toThrow(/three parts/);
    expect(() => decodePlan('H1-9-0A')).toThrow(/"9" is not a level/);
    expect(() => decodePlan('H1-0-1A')).toThrow(/not in the list/);
    expect(() => decodePlan('H1-0-0')).toThrow(/is not a segment/);
    expect(() => decodePlan('H1-0.0-0A')).toThrow(/listed twice/);
    expect(() => decodePlan('H1-0.2-0A.0B')).toThrow(/same level/);
    expect(() => decodePlan('H1-0.2-0A.10')).toThrow(/no valid length/);
    // A custom id is pairs of hex digits; this one has five.
    expect(() => decodePlan('H1-X6E696-0A')).toThrow(/is not a level/);
    expect(() => decodePlan('H1-X6E69676874-0A')).toThrow(/built-in level/);
  });
});
