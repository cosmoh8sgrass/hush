import { describe, expect, it } from 'vitest';
import { decodePlan, encodePlan, makeTestPlan, summariseNight, syntheticRecording, type PlanPlace, type PlanTimeline, type Recording } from '@u1-hush/acoustics';
import { formatClock, runtimeUtcOffset } from '../lib/format';
import { parseHash, planFromRoute } from '../lib/route';
import { modeFromRoute, nightLink } from './modes';
import { nightHeadline, placeText } from './nightwords';
import { clockOfMark, marksFromClock, secondsAtClock } from './printclock';

const START = Date.UTC(2026, 11, 21, 17, 40);
const clock = (at: number): string => formatClock(at, runtimeUtcOffset(at));
const HOUR = 3600;

const plan: PlanTimeline = { totalSeconds: 600 + 6 * HOUR, firstLayerSeconds: 600, segments: [{ quiet: true, level: 'night', start: 600, end: 600 + 6 * HOUR, layer: 1 }] };

function recording(seconds: number): Recording {
  const blank = syntheticRecording({ plan: makeTestPlan({ blocks: 2 }), offsetSeconds: 0, stretch: 1, normalDb: -50, quietDb: -50, noiseDb: 1, seed: 1 });
  const levels = Float32Array.from({ length: seconds * 8 }, (_, i) => (i >= 2000 * 8 && i < 2006 * 8 ? -30 : -60));
  return { ...blank, startedAt: new Date(START).toISOString(), levels, durationSeconds: seconds, impulses: undefined, bands: undefined, tones: undefined, plan, sync: undefined };
}

describe('the times an owner types in the morning', () => {
  const log = recording(8 * HOUR);

  it('are found on the right side of midnight, during the log or before it', () => {
    expect(secondsAtClock(log, clock(START + 5 * HOUR * 1000))).toBe(5 * HOUR);
    expect(secondsAtClock(log, clock(START - 60 * 60_000))).toBe(-HOUR);
    expect(secondsAtClock(log, '25:00')).toBeNull();
  });

  it('become marks that read back as the same times', () => {
    const marks = marksFromClock(log, plan, clock(START + 30 * 60_000), clock(START + (0.5 * HOUR + 6.2 * HOUR) * 1000));
    expect(marks).toEqual([
      { planSeconds: 600, recordingSeconds: 1800 },
      { planSeconds: plan.totalSeconds, recordingSeconds: 6.7 * HOUR },
    ]);
    expect(clockOfMark({ ...log, sync: marks as Exclude<typeof marks, string> }, 600)).toBe(clock(START + 30 * 60_000));
  });

  it('are refused when no print runs that fast', () => {
    expect(marksFromClock(log, plan, clock(START), clock(START + 3 * HOUR * 1000))).toMatch(/do not fit/);
  });
});

describe('the words for a night', () => {
  it('name the loudest moment by the clock and by how far it stood above the quiet', () => {
    const log = recording(2 * HOUR);
    expect(nightHeadline(summariseNight(log), log)).toBe(`Loudest at ${clock(START + 2000_000)}: 30 dB above the quietest part of the night.`);
  });

  it('claim no level and no single layer that the clock cannot tell', () => {
    const place: PlanPlace = { state: 'printing', level: null, layers: [41, 45], toolChangeEvery: 40 };
    expect(placeText(place)).toBe('around layers 41 to 45, a tool change about every 40 s there');
    expect(placeText({ ...place, level: 'night', layers: [7, 7], toolChangeEvery: null })).toBe('Night, around layer 7');
    expect(placeText({ state: 'over', level: null, layers: null, toolChangeEvery: null })).toBe('after the print had ended');
  });
});

describe('nightLink', () => {
  it('opens the night log with the plan', () => {
    const route = parseHash(new URL(nightLink('https://example.org/app/#/quiet', encodePlan(plan))).hash);
    expect(modeFromRoute(route)).toBe('night');
    expect(decodePlan(planFromRoute(route)!)).toEqual(plan);
  });
});
