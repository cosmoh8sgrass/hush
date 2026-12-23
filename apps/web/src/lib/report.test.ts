import { LEVELS } from '@u1-hush/core';
import type { HushReport, LayerPlan, QuietPolicy } from '@u1-hush/core';
import type { MotionStats } from '@u1-hush/sim';
import { describe, expect, it } from 'vitest';
import { aboveCapLines, comparisonOf, controlledPeaks, editLines, everyLayerQuiet, headline, reportText } from './report';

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
  coverFanMax: 0.3,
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
    hardStarts: 0,
    zReversals: 0,
    zPeakAccel: 500,
    zPeakVelocity: 30,
    partFanDuty: 0.8,
    auxFanDuty: 0.7,
    secondsByFeature: {},
    hardStartsByFeature: {},
    ...patch,
  };
}

function report(patch: Partial<HushReport> = {}): HushReport {
  const beforeTime = 8 * 3600 + 56 * 60; // finishes 07:11
  const afterTime = beforeTime + 37 * 60; // finishes 07:48
  const layers: LayerPlan[] = [
    { index: 0, z: 0.2, level: 'normal', startTime: 400, endTime: 17_000, hardStarts: 900, sliced: { seconds: 16_600, hardStarts: 900 } },
    { index: 1, z: 0.4, level: 'night', startTime: 17_000, endTime: afterTime - 20, hardStarts: 12, sliced: { seconds: 13_000, hardStarts: 6841 } },
  ];
  return {
    policy: NIGHT,
    policies: [NIGHT],
    before: { time: beforeTime, finishAt: START + beforeTime * 1000, stats: stats({ time: beforeTime }) },
    after: { time: afterTime, finishAt: START + afterTime * 1000, stats: stats({ time: afterTime }) },
    timeAddedSeconds: 37 * 60,
    timeAddedPercent: (37 * 60 * 100) / beforeTime,
    quietSeconds: 4 * 3600 + 12 * 60,
    quietStretch: null,
    avoided: null,
    layers,
    switches: [{ layer: 1, z: 0.4, atSeconds: 17_000, atClock: START + 17_000_000, from: 'normal', to: 'night' }],
    edits: { feedRatesCapped: 1200, accelLinesCapped: 1, toolChangesWrapped: 121, fanLinesCapped: 0, coverFanLinesCapped: 0, lightLinesAdded: 0, linesInserted: 40, linesChanged: 1201 },
    finishBy: null,
    budget: null,
    lightOff: false,
    pauses: [],
    toolChanges: { all: 121, quiet: 121 },
    warnings: [],
    startAt: START,
    utcOffsetMinutes: IST,
    abBlocks: null,
    quietControlled: null,
    aboveCaps: [],
    endQuiet: true,
    protectSurface: false,
    limitAuxFan: true,
    limitCoverFan: true,
    ...patch,
  };
}

const TOOL_CHANGE_MOVES = {
  reason: 'tool-change' as const,
  note: 'The firmware runs its own tool-change moves at 5,000 mm/s².',
  moves: 1764,
  seconds: 780,
  peakVelocity: 200,
  peakAccel: 5000,
};

describe('headline', () => {
  it('states the quiet time, the finish and the cost', () => {
    expect(headline(report())).toEqual({
      lead: '4 h 12 min of this print will run in Night mode.',
      follow: 'It will finish at 07:48 on Tue 22 Dec, 37 minutes later than normal.',
    });
  });

  it('leaves the date out when the print ends the day it starts', () => {
    const short = report();
    short.after = { ...short.after, time: 3600, finishAt: START + 3600_000 };
    expect(headline(short).follow).toBe('It will finish at 23:15, 37 minutes later than normal.');
  });

  it('says so when every layer is quiet', () => {
    const all = report();
    all.layers = all.layers.map((l) => ({ ...l, level: 'night' }));
    expect(headline(all).lead).toBe('All of this print will run in Night mode.');
  });

  it('says so when nothing was changed', () => {
    const none = report({ quietSeconds: 0, timeAddedSeconds: 0 });
    expect(headline(none)).toEqual({
      lead: 'No part of this print falls inside your quiet hours, so the file is unchanged.',
      follow: 'It will finish at 07:48 on Tue 22 Dec.',
    });
  });

  it('does not call a few seconds "later"', () => {
    expect(headline(report({ timeAddedSeconds: 12 })).follow).toMatch(/about the same time as normal\.$/);
  });

  it('handles a print that gets shorter', () => {
    expect(headline(report({ timeAddedSeconds: -300 })).follow).toMatch(/5 minutes earlier than normal\.$/);
  });

  it('describes A/B test mode by its blocks', () => {
    const abBlocks = [
      { index: 0, quiet: false, level: 'normal', firstLayer: 2, lastLayer: 9, start: 500, end: 800 },
      { index: 1, quiet: true, level: 'night', firstLayer: 10, lastLayer: 17, start: 800, end: 1100 },
      { index: 2, quiet: false, level: 'normal', firstLayer: 18, lastLayer: 25, start: 1100, end: 1400 },
    ];
    expect(headline(report({ abBlocks })).lead).toBe(
      'This print will alternate between normal and Night mode in 3 blocks, so the two can be measured on one print.',
    );
  });

  it('reads the clock offset from the report', () => {
    expect(headline(report({ utcOffsetMinutes: 0 })).follow).toBe('It will finish at 02:18 on Tue 22 Dec, 37 minutes later than normal.');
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

describe('controlledPeaks', () => {
  const quietControlled = {
    before: stats({ peakVelocity: 500, peakAccel: 10000, zPeakAccel: 500, zReversals: 40 }),
    after: stats({ peakVelocity: 200, peakAccel: 2500, zPeakAccel: 200, zReversals: 40 }),
  };

  it('has nothing to show when no layer is quiet', () => {
    expect(controlledPeaks(report())).toBeNull();
  });

  it('takes the peaks from the moves Hush controls, not the whole print', () => {
    const peaks = controlledPeaks(report({ quietControlled }));
    expect(peaks?.speed).toEqual({ from: 500, to: 200, stillReached: null });
    expect(peaks?.accel).toEqual({ from: 10000, to: 2500, stillReached: null });
    expect(peaks?.zAccel).toEqual({ from: 500, to: 200, stillReached: null });
  });

  it('names the higher peak of moves Hush could not change', () => {
    const peaks = controlledPeaks(report({ quietControlled, aboveCaps: [TOOL_CHANGE_MOVES] }));
    expect(peaks?.accel.stillReached).toBe(5000);
    expect(peaks?.speed.stillReached).toBeNull();
  });
});

describe('aboveCapLines', () => {
  it('lists the moves that cost the most time first, in the engine’s words', () => {
    const walls = { reason: 'protected-surface' as const, note: 'Outer walls keep their sliced speed.', moves: 13935, seconds: 2340, peakVelocity: 200, peakAccel: 5000 };
    const lines = aboveCapLines(report({ aboveCaps: [TOOL_CHANGE_MOVES, walls] }));
    expect(lines.map((line) => line.note)).toEqual([walls.note, TOOL_CHANGE_MOVES.note]);
    expect(lines[1]?.detail).toBe('1,764 moves, 13 min in total, up to 200 mm/s and 5,000 mm/s²');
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
    expect(text).not.toContain('Warnings');
  });

  it('names both levels of a night with two', () => {
    const text = reportText({ ...input, report: report({ policies: [LEVELS.silent, LEVELS.evening] }) });
    expect(text).toContain('will run in Silent and Evening mode.');
    expect(text).toContain('Silent: travel 120 mm/s');
    expect(text).toContain('Evening: travel 300 mm/s, print 200 mm/s, acceleration 5,000 mm/s^2\n');
  });

  it('gives the controlled peaks next to what Hush could not change', () => {
    const quietControlled = { before: stats({ peakAccel: 10000 }), after: stats({ peakAccel: 2500 }) };
    const text = reportText({ ...input, report: report({ quietControlled, aboveCaps: [TOOL_CHANGE_MOVES] }) });
    expect(text).toContain('XY acceleration: 10,000 -> 2,500 mm/s^2 (moves Hush could not change reach 5,000)');
    expect(text).toContain('- The firmware runs its own tool-change moves at 5,000 mm/s². (1,764 moves, 13 min in total, up to 200 mm/s and 5,000 mm/s^2)');
  });

  it('includes warnings and the finish-by outcome when present', () => {
    const text = reportText({
      ...input,
      report: report({
        warnings: [{ code: 'x', message: 'Heating time is an estimate.' }],
        finishBy: { requested: START + 10 * 3600_000, met: true, loosened: true, note: 'Night finishes in time.' },
      }),
    });
    expect(text).toContain('Finish by 08:15 on Tue 22 Dec: met');
    expect(text).toContain('Night finishes in time.');
    expect(text).toContain('Night, loosened: travel 200 mm/s, print 140 mm/s, acceleration 2,500 mm/s^2, auxiliary fan 50 %, top cover fan 30 %');
    expect(text).toContain('- Heating time is an estimate.');
  });
});
