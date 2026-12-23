import { describe, expect, it } from 'vitest';
import { QUICK_SETTLE_SECONDS, QUICK_STRETCHES } from '@u1-hush/acoustics';
import { inRecording, isComplete, QUICK_START, quickPhase, quickReducer, switchCommands, type QuickEvent, type QuickRun } from './quick';

const play = (events: QuickEvent[], from: QuickRun = QUICK_START): QuickRun => events.reduce(quickReducer, from);
const LISTEN = 30;
const tick = (at: number): QuickEvent => ({ type: 'tick', at, listenSeconds: LISTEN });

describe('quickReducer', () => {
  it('listens for exactly the chosen time after the wait, however late the page notices', () => {
    const run = play([{ type: 'switched', at: 100_000 }, tick(137_999), tick(141_300)]);
    expect(run.done).toEqual([{ quiet: false, start: 100_000 + QUICK_SETTLE_SECONDS * 1000, end: 100_000 + (QUICK_SETTLE_SECONDS + LISTEN) * 1000 }]);
    expect(run.switchedAt).toBeNull();
  });

  it('takes normal and quiet in turns and ends after four of each', () => {
    let run = QUICK_START;
    for (let i = 0; i < QUICK_STRETCHES + 2; i++) run = play([{ type: 'switched', at: i * 60_000 }, tick(i * 60_000 + 40_000)], run);
    expect(run.done.map((s) => s.quiet)).toEqual([false, true, false, true, false, true, false, true]);
    expect(isComplete(run)).toBe(true);
    expect(quickPhase(run, 0, LISTEN).phase).toBe('complete');
  });

  it('repeats a spoiled stretch on the same side, and the last one when nothing is running', () => {
    const one = play([{ type: 'switched', at: 0 }, tick(40_000)]);
    const spoiled = play([{ type: 'switched', at: 60_000 }, { type: 'again' }], one);
    expect(spoiled).toEqual(one);
    expect(quickReducer(one, { type: 'again' })).toEqual(QUICK_START);
  });

  it('goes on from an even number of stretches when the phone was moved, so that a figure is still possible', () => {
    let run = QUICK_START;
    for (let i = 0; i < 3; i++) run = play([{ type: 'switched', at: i * 60_000 }, tick(i * 60_000 + 40_000)], run);
    const moved = play([{ type: 'switched', at: 200_000 }, { type: 'moved' }], run);
    expect(moved).toEqual({ done: run.done.slice(0, 2), switchedAt: null });
    expect(quickReducer(moved, { type: 'moved' })).toEqual(moved);
  });

  it('says how long is left of the wait and of the listening', () => {
    const run = play([{ type: 'switched', at: 0 }]);
    expect(quickPhase(run, 3000, LISTEN)).toEqual({ phase: 'settle', left: 5 });
    expect(quickPhase(run, 10_000, LISTEN)).toEqual({ phase: 'listen', left: 28 });
  });
});

describe('inRecording', () => {
  it('counts from the start of the recording', () => {
    expect(inRecording([{ quiet: true, start: 61_500, end: 91_500 }], 60_000)).toEqual([{ quiet: true, start: 1.5, end: 31.5 }]);
  });
});

describe('switchCommands', () => {
  it('never types a top speed under the 170 mm/s the nozzle wipe needs, nor over the 500 of the stock printer', () => {
    expect(switchCommands('stock', 'silent')).toEqual({ quiet: 'SET_VELOCITY_LIMIT VELOCITY=170', normal: 'SET_VELOCITY_LIMIT VELOCITY=500' });
    expect(switchCommands('stock', 'night').quiet).toBe('SET_VELOCITY_LIMIT VELOCITY=200');
    expect(switchCommands('macros', 'night')).toEqual({ quiet: 'HUSH LEVEL=night', normal: 'HUSH_OFF' });
  });
});
