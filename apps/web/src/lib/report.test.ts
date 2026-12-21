import type { HushReport, LayerPlan, QuietPolicy } from '@u1-hush/core';
import type { MotionStats } from '@u1-hush/sim';
import { describe, expect, it } from 'vitest';
import { comparisonOf, editLines, everyLayerQuiet, formatBlockLength, headline, reportText } from './report';

const IST = 330;
// 22:15 IST on Mon 21 Dec 2026
const START = Date.UTC(2026, 11, 21, 16, 45);

const NIGHT: QuietPolicy = {
  id: 'night',
  label: 'Night',
  travelSpeed: 200,
  printSpeed: 140,
  accel: 2500,
  squareCornerVelocity: 6,
  zAccel: 200,
  zVelocity: 15,
  dockSpeed: 200,
  auxFanMax: 0.5,
  partFanMax: null,
};

function stats(patch: Partial<MotionStats>): MotionStats {
  return {
    time: 0,
    motionTime: 0,
    printTime: 0,
    travelTime: 0,
    toolChangeTime: 0,
    waitTime: 0,
    toolChanges: 180,
    distance: 0,
    travelDistance: 0,
    peakVelocity: 500,
    peakAccel: 10000,
    secondsAtVelocity: [],
    secondsAtAccel: [],
    accelPhases: 0,
    zReversals: 0,
    zPeakAccel: 500,
    zPeakVelocity: 30,
    partFanDuty: 0.8,
    auxFanDuty: 0.7,
    secondsByFeature: {},
    ...patch,
  };
}

function report(patch: Partial<HushReport> = {}): HushReport {
  const beforeTime = 8 * 3600 + 56 * 60; // finishes 07:11
  const afterTime = beforeTime + 37 * 60; // finishes 07:48
  const layers: LayerPlan[] = [
    { index: 0, z: 0.2, level: 'normal', startTime: 400, endTime: 17_000 },
    { index: 1, z: 0.4, level: 'night', startTime: 17_000, endTime: afterTime - 20 },
  ];
  return {
    policy: NIGHT,
    before: { time: beforeTime, finishAt: START + beforeTime * 1000, stats: stats({ time: beforeTime }) },
    after: { time: afterTime, finishAt: START + afterTime * 1000, stats: stats({ time: afterTime }) },
    timeAddedSeconds: 37 * 60,
    timeAddedPercent: (37 * 60 * 100) / beforeTime,
    quietSeconds: 4 * 3600 + 12 * 60,
    quietStretch: null,
    layers,
    switches: [{ layer: 1, z: 0.4, atSeconds: 17_000, atClock: START + 17_000_000, from: 'normal', to: 'night' }],
    edits: { feedRatesCapped: 1200, accelLinesCapped: 1, toolChangesWrapped: 121, fanLinesCapped: 0, linesInserted: 40, linesChanged: 1201 },
    finishBy: null,
    warnings: [],
    startAt: START,
    utcOffsetMinutes: IST,
    abBlocks: null,
    ...patch,
  };
}

describe('formatBlockLength', () => {
  it('keeps seconds when the length is not whole minutes', () => {
    expect(formatBlockLength(90)).toBe('90 seconds');
    expect(formatBlockLength(180)).toBe('3 minutes');
    expect(formatBlockLength(60)).toBe('1 minute');
  });
});

describe('headline', () => {
  it('states the quiet time, the finish and the cost', () => {
    expect(headline(report(), null)).toEqual({
      lead: '4 h 12 min of this print will run in Night mode.',
      follow: 'It will finish at 07:48 on Tue 22 Dec, 37 minutes later than normal.',
    });
  });

  it('leaves the date out when the print ends the day it starts', () => {
    const short = report();
    short.after = { ...short.after, time: 3600, finishAt: START + 3600_000 };
    expect(headline(short, null).follow).toBe('It will finish at 23:15, 37 minutes later than normal.');
  });

  it('says so when every layer is quiet', () => {
    const all = report();
    all.layers = all.layers.map((l) => ({ ...l, level: 'night' }));
    expect(headline(all, null).lead).toBe('All of this print will run in Night mode.');
  });

  it('says so when nothing was changed', () => {
    const none = report({ quietSeconds: 0, timeAddedSeconds: 0 });
    expect(headline(none, null)).toEqual({
      lead: 'No part of this print falls inside your quiet hours, so the file is unchanged.',
      follow: 'It will finish at 07:48 on Tue 22 Dec.',
    });
  });

  it('does not call a few seconds "later"', () => {
    expect(headline(report({ timeAddedSeconds: 12 }), null).follow).toMatch(/about the same time as normal\.$/);
  });

  it('handles a print that gets shorter', () => {
    expect(headline(report({ timeAddedSeconds: -300 }), null).follow).toMatch(/5 minutes earlier than normal\.$/);
  });

  it('describes A/B test mode by its blocks', () => {
    const abBlocks = [
      { index: 0, quiet: false, level: 'normal', firstLayer: 2, lastLayer: 9, start: 500, end: 800 },
      { index: 1, quiet: true, level: 'night', firstLayer: 10, lastLayer: 17, start: 800, end: 1100 },
      { index: 2, quiet: false, level: 'normal', firstLayer: 18, lastLayer: 25, start: 1100, end: 1400 },
    ];
    expect(headline(report({ abBlocks }), 300).lead).toBe(
      'This print will alternate between normal and Night mode in 3 blocks of at least 5 minutes, so the two can be measured on one print.',
    );
    expect(headline(report({ abBlocks }), 90).lead).toContain('3 blocks of at least 90 seconds');
  });

  it('reads the clock offset from the report', () => {
    expect(headline(report({ utcOffsetMinutes: 0 }), null).follow).toBe('It will finish at 02:18 on Tue 22 Dec, 37 minutes later than normal.');
  });
});

describe('everyLayerQuiet', () => {
  it('is false for an empty plan', () => {
    expect(everyLayerQuiet(report({ layers: [] }))).toBe(false);
  });
});

describe('comparisonOf', () => {
  it('prefers the quiet stretches when the report has them', () => {
    const quietStretch = { before: stats({ peakVelocity: 500 }), after: stats({ peakVelocity: 200 }) };
    const picked = comparisonOf(report({ quietStretch }));
    expect(picked.scope).toBe('quiet');
    expect(picked.after.peakVelocity).toBe(200);
  });

  it('calls it all layers when every layer is quiet', () => {
    const quietStretch = { before: stats({}), after: stats({}) };
    const all = report({ quietStretch });
    all.layers = all.layers.map((l) => ({ ...l, level: 'night' }));
    expect(comparisonOf(all).scope).toBe('layers');
  });

  it('falls back to the whole print', () => {
    const picked = comparisonOf(report());
    expect(picked.scope).toBe('whole');
    expect(picked.before.time).toBe(report().before.time);
  });
});

describe('editLines', () => {
  it('leaves out zero counts and uses the singular for one', () => {
    const lines = editLines(report().edits);
    expect(lines.map((l) => l.key)).toEqual(['feedRatesCapped', 'accelLinesCapped', 'toolChangesWrapped', 'linesInserted', 'linesChanged']);
    expect(lines[0]?.text).toBe('1,200 moves given a lower speed');
    expect(lines[1]?.text).toBe('1 acceleration setting lowered');
  });
});

describe('reportText', () => {
  const input = {
    sourceName: 'dragon.gcode',
    outputName: 'dragon_hush.gcode',
    plateName: null,
    firmware: '2.2.0 (u1-klipper ec74215)',
    abBlockSeconds: null,
    sample: false,
  };

  it('contains the headline, the times, the switches and the provenance', () => {
    const text = reportText({ ...input, report: report() });
    expect(text).toContain('Hush report (predicted)');
    expect(text).toContain('4 h 12 min of this print will run in Night mode.');
    expect(text).toContain('Print starts: Mon 21 Dec 22:15');
    expect(text).toContain('Finish as sliced: 07:11 on Tue 22 Dec (8 h 56 min)');
    expect(text).toContain('Time added: +37 min (+6.9 %)');
    expect(text).toContain('Tool changes slowed: 121 of 180');
    expect(text).toContain('layer 2 (z 0.40 mm)  Normal -> Night');
    expect(text).toContain('firmware 2.2.0 (u1-klipper ec74215)');
    expect(text).not.toContain('SAMPLE DATA');
    expect(text).not.toContain('Warnings');
  });

  it('marks sample data on the first line', () => {
    const text = reportText({ ...input, sample: true, report: report() });
    expect(text.split('\n')[0]).toMatch(/^SAMPLE DATA/);
  });

  it('includes warnings and the finish-by outcome when present', () => {
    const text = reportText({
      ...input,
      report: report({
        warnings: [{ code: 'x', message: 'Heating time is an estimate.' }],
        finishBy: { requested: START + 10 * 3600_000, met: true, levelUsed: 'night', note: 'Night finishes in time.' },
      }),
    });
    expect(text).toContain('Finish by 08:15 on Tue 22 Dec: met');
    expect(text).toContain('Night finishes in time.');
    expect(text).toContain('- Heating time is an estimate.');
  });
});
