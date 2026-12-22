import { describe, expect, it } from 'vitest';
import { assessCheck, type PlanTimeline } from '@u1-hush/acoustics';
import { autoStopAt, nextMarkPoint, planPosition, planSecondsAt } from './clock';
import { FIRST_STEP, flowReducer, stepStatus, type FlowEvent, type PlanFlow } from './flow';

const check = assessCheck({
  sampleRate: 48000,
  requested: {},
  granted: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  processor: 'worklet',
  seconds: 5,
  levelDb: -55,
  loudDb: -53,
  floorDb: -60,
  peak: 0.05,
  clippedSamples: 0,
});

const play = (events: FlowEvent[], from: PlanFlow = FIRST_STEP): PlanFlow => events.reduce(flowReducer, from);

describe('flowReducer', () => {
  it('drops a self-test result that arrives after the owner started over', () => {
    const checking = play([{ type: 'open' }, { type: 'opened' }]);
    expect(checking.phase).toBe('checking');
    const restarted = flowReducer(checking, { type: 'reset' });
    expect(flowReducer(restarted, { type: 'checked', check, shake: null })).toBe(restarted);
  });

  it("keeps the owner's marks in plan order, drops a double tap, takes one back, and runs no step out of order", () => {
    const recording = play([{ type: 'open' }, { type: 'opened' }, { type: 'checked', check, shake: null }, { type: 'start' }, { type: 'started', at: 1000 }]);
    expect(recording).toEqual({ phase: 'recording', startedAt: 1000, marks: [] });
    const first = { planSeconds: 420, at: 5000 };
    const second = { planSeconds: 900, at: 485_000 };
    const twice = play([{ type: 'mark', mark: first }, { type: 'mark', mark: { planSeconds: 420, at: 5200 } }, { type: 'mark', mark: second }], recording);
    expect(twice).toEqual({ phase: 'recording', startedAt: 1000, marks: [first, second] });
    expect(flowReducer(twice, { type: 'undo-mark' })).toEqual({ phase: 'recording', startedAt: 1000, marks: [first] });
    expect(flowReducer(recording, { type: 'open' })).toBe(recording);
    expect(stepStatus(recording, 'check')).toBe('done');
    expect(stepStatus(recording, 'record')).toBe('active');
    expect(stepStatus(recording, 'result')).toBe('todo');
  });
});

describe('plan clock', () => {
  const plan: PlanTimeline = {
    totalSeconds: 700,
    firstLayerSeconds: 300,
    segments: [
      { quiet: false, level: 'normal', start: 320, end: 400, layer: 3 },
      { quiet: true, level: 'night', start: 400, end: 550, layer: 7 },
      { quiet: false, level: 'normal', start: 550, end: 700, layer: 12 },
    ],
  };

  it('says which block should be printing and how long it has left', () => {
    expect(planPosition(plan, 310)).toEqual({ state: 'before', secondsToStart: 10 });
    expect(planPosition(plan, 420)).toMatchObject({ state: 'in', index: 1, count: 3, remainingSeconds: 130, block: { level: 'night' } });
    expect(planPosition(plan, 700)).toEqual({ state: 'after' });
  });

  it("runs from the owner's last mark, and does not guess before the first", () => {
    expect(planSecondsAt([], 9_000)).toBeNull();
    const marks = [{ planSeconds: 300, at: 1_000_000 }];
    expect(planSecondsAt(marks, 1_060_000)).toBe(360);
    expect(planSecondsAt([...marks, { planSeconds: 550, at: 1_300_000 }], 1_310_000)).toBe(560);
  });

  it('offers a second mark in the later half of the print, and none once that is past', () => {
    expect(nextMarkPoint(plan, 300)).toEqual({ planSeconds: 550, layer: 12 });
    expect(nextMarkPoint(plan, 570)).toEqual({ planSeconds: 550, layer: 12 });
    expect(nextMarkPoint(plan, 600)).toBeNull();
  });

  it('stops after the slowest pace the analysis accepts, counted from the last mark, with time to hear the room again', () => {
    expect(autoStopAt(plan, 5_000, [])).toBe(5_000 + 1000 * (805 + 60));
    expect(autoStopAt(plan, 5_000, [{ planSeconds: 300, at: 900_000 }])).toBe(900_000 + 1000 * (460 + 60));
  });
});
