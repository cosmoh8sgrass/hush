import { describe, expect, it } from 'vitest';
import type { MeterRecording } from './adapter';
import { describeMicrophoneError, INITIAL_METER_STATE, meterReducer, stepStatus, type MeterEvent, type MeterState } from './session';

const RECORDING: MeterRecording = {
  durationSeconds: 600,
  stretches: [],
  differenceDb: null,
  exportFile: () => ({ blob: new Blob([]), fileName: 'x.csv' }),
};

function play(events: MeterEvent[], from: MeterState = INITIAL_METER_STATE): MeterState {
  return events.reduce(meterReducer, from);
}

const TO_READY: MeterEvent[] = [{ type: 'request' }, { type: 'opened' }, { type: 'checked', check: { ok: true, problems: [] } }];

describe('meterReducer', () => {
  it('walks the whole measurement in order', () => {
    expect(play([{ type: 'request' }]).phase).toBe('requesting');
    expect(play([{ type: 'request' }, { type: 'opened' }]).phase).toBe('checking');
    expect(play(TO_READY)).toEqual({ phase: 'ready', check: { ok: true, problems: [] } });
    expect(play([...TO_READY, { type: 'record', at: 1000 }])).toEqual({ phase: 'recording', startedAt: 1000 });
    expect(play([...TO_READY, { type: 'record', at: 1000 }, { type: 'stop' }])).toEqual({ phase: 'stopping', startedAt: 1000 });
    expect(play([...TO_READY, { type: 'record', at: 1000 }, { type: 'stop' }, { type: 'finished', recording: RECORDING }])).toEqual({
      phase: 'finished',
      recording: RECORDING,
    });
  });

  it('lets the owner try again after the microphone was refused', () => {
    const blocked = play([{ type: 'request' }, { type: 'blocked', message: 'No.' }]);
    expect(blocked).toEqual({ phase: 'blocked', message: 'No.' });
    expect(meterReducer(blocked, { type: 'request' }).phase).toBe('requesting');
  });

  it('ignores events that arrive in the wrong phase', () => {
    expect(meterReducer(INITIAL_METER_STATE, { type: 'record', at: 5 })).toBe(INITIAL_METER_STATE);
    expect(meterReducer(INITIAL_METER_STATE, { type: 'checked', check: { ok: true, problems: [] } })).toBe(INITIAL_METER_STATE);
    expect(meterReducer(INITIAL_METER_STATE, { type: 'finished', recording: RECORDING })).toBe(INITIAL_METER_STATE);
    const recording = play([...TO_READY, { type: 'record', at: 1 }]);
    expect(meterReducer(recording, { type: 'request' })).toBe(recording);
  });

  it('can fail from any phase and reset from failure', () => {
    const failed = meterReducer(play(TO_READY), { type: 'failed', message: 'The microphone stopped.' });
    expect(failed).toEqual({ phase: 'failed', message: 'The microphone stopped.' });
    expect(meterReducer(failed, { type: 'reset' })).toEqual(INITIAL_METER_STATE);
    expect(meterReducer(failed, { type: 'request' }).phase).toBe('requesting');
  });
});

describe('stepStatus', () => {
  it('marks only the first step active at the start', () => {
    expect(['microphone', 'placement', 'record', 'result'].map((s) => stepStatus(INITIAL_METER_STATE, s as never))).toEqual([
      'active',
      'todo',
      'todo',
      'todo',
    ]);
  });

  it('moves on as the measurement advances', () => {
    const ready = play(TO_READY);
    expect(stepStatus(ready, 'microphone')).toBe('done');
    expect(stepStatus(ready, 'placement')).toBe('active');
    const recording = play([...TO_READY, { type: 'record', at: 1 }]);
    expect(stepStatus(recording, 'placement')).toBe('done');
    expect(stepStatus(recording, 'record')).toBe('active');
    expect(stepStatus(recording, 'result')).toBe('todo');
    const finished = play([...TO_READY, { type: 'record', at: 1 }, { type: 'stop' }, { type: 'finished', recording: RECORDING }]);
    expect(stepStatus(finished, 'record')).toBe('done');
    expect(stepStatus(finished, 'result')).toBe('active');
  });

  it('sends a failed measurement back to the first step', () => {
    const failed: MeterState = { phase: 'failed', message: 'x' };
    expect(stepStatus(failed, 'microphone')).toBe('active');
    expect(stepStatus(failed, 'record')).toBe('todo');
  });
});

describe('describeMicrophoneError', () => {
  it('explains a refused permission', () => {
    const error = new Error('Permission denied');
    error.name = 'NotAllowedError';
    expect(describeMicrophoneError(error)).toMatch(/did not allow the microphone/);
  });

  it('explains a missing microphone', () => {
    const error = new Error('Requested device not found');
    error.name = 'NotFoundError';
    expect(describeMicrophoneError(error)).toBe('No microphone was found on this device.');
  });

  it('passes through a message it does not recognise', () => {
    expect(describeMicrophoneError(new Error('Meter not connected in this build'))).toBe('Meter not connected in this build');
    expect(describeMicrophoneError('odd')).toBe('The microphone could not be opened.');
  });
});
