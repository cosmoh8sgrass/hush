import { describe, expect, it } from 'vitest';
import { assessCheck, type PlanTimeline } from '@u1-hush/acoustics';
import { autoStopSeconds, planPosition } from './clock';
import { FIRST_STEP, flowReducer, stepStatus, type FlowEvent, type PlanFlow } from './flow';

const check = assessCheck({
  sampleRate: 48000,
  requested: {},
  granted: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  processor: 'worklet',
  seconds: 5,
  levelDb: -55,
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
    expect(flowReducer(restarted, { type: 'checked', check })).toBe(restarted);
  });

  it('keeps the print start the owner marked, and runs no further step out of order', () => {
    const recording = play([{ type: 'open' }, { type: 'opened' }, { type: 'checked', check }, { type: 'start' }, { type: 'started', at: 1000 }]);
    expect(recording).toEqual({ phase: 'recording', startedAt: 1000, printAt: null });
    expect(flowReducer(recording, { type: 'print-started', at: 5000 })).toEqual({ phase: 'recording', startedAt: 1000, printAt: 5000 });
    expect(flowReducer(recording, { type: 'open' })).toBe(recording);
    expect(stepStatus(recording, 'check')).toBe('done');
    expect(stepStatus(recording, 'record')).toBe('active');
    expect(stepStatus(recording, 'result')).toBe('todo');
  });
});

describe('plan clock', () => {
  const plan: PlanTimeline = {
    totalSeconds: 400,
    segments: [
      { quiet: false, level: 'normal', start: 0, end: 100 },
      { quiet: true, level: 'night', start: 100, end: 250 },
      { quiet: false, level: 'normal', start: 250, end: 400 },
    ],
  };

  it('says which block should be printing and how long it has left', () => {
    expect(planPosition(plan, 120)).toMatchObject({ state: 'in', index: 1, count: 3, remainingSeconds: 130, block: { level: 'night' } });
    expect(planPosition(plan, 400)).toEqual({ state: 'after' });
  });

  it('stops after the slowest pace the analysis accepts, with time to hear the room again', () => {
    expect(autoStopSeconds(plan)).toBe(400 * 1.15 + 60);
  });
});
