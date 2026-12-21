import type { MeterRecording, MicrophoneCheck } from './adapter';

/** Where a measurement stands. The page renders one view per phase. */
export type MeterState =
  | { phase: 'idle' }
  | { phase: 'requesting' }
  | { phase: 'blocked'; message: string }
  | { phase: 'checking' }
  | { phase: 'ready'; check: MicrophoneCheck }
  | { phase: 'recording'; startedAt: number }
  | { phase: 'stopping'; startedAt: number }
  | { phase: 'finished'; recording: MeterRecording }
  | { phase: 'failed'; message: string };

export type MeterEvent =
  | { type: 'request' }
  | { type: 'blocked'; message: string }
  | { type: 'opened' }
  | { type: 'checked'; check: MicrophoneCheck }
  | { type: 'record'; at: number }
  | { type: 'stop' }
  | { type: 'finished'; recording: MeterRecording }
  | { type: 'failed'; message: string }
  | { type: 'reset' };

export const INITIAL_METER_STATE: MeterState = { phase: 'idle' };

/**
 * Events that arrive out of order are ignored instead of trusted: a late "checked" after
 * the owner has left the page must not reopen the flow.
 */
export function meterReducer(state: MeterState, event: MeterEvent): MeterState {
  switch (event.type) {
    case 'reset':
      return INITIAL_METER_STATE;
    case 'failed':
      return { phase: 'failed', message: event.message };
    case 'request':
      return state.phase === 'idle' || state.phase === 'blocked' || state.phase === 'failed' ? { phase: 'requesting' } : state;
    case 'blocked':
      return state.phase === 'requesting' ? { phase: 'blocked', message: event.message } : state;
    case 'opened':
      return state.phase === 'requesting' ? { phase: 'checking' } : state;
    case 'checked':
      return state.phase === 'checking' ? { phase: 'ready', check: event.check } : state;
    case 'record':
      return state.phase === 'ready' ? { phase: 'recording', startedAt: event.at } : state;
    case 'stop':
      return state.phase === 'recording' ? { phase: 'stopping', startedAt: state.startedAt } : state;
    case 'finished':
      return state.phase === 'stopping' ? { phase: 'finished', recording: event.recording } : state;
  }
}

export type StepStatus = 'todo' | 'active' | 'done';

const ORDER: Array<MeterState['phase']> = ['idle', 'requesting', 'blocked', 'checking', 'ready', 'recording', 'stopping', 'finished'];

/** The four steps the page shows, in order. */
export const METER_STEPS = ['microphone', 'placement', 'record', 'result'] as const;
export type MeterStep = (typeof METER_STEPS)[number];

const STEP_START: Record<MeterStep, MeterState['phase']> = {
  microphone: 'idle',
  placement: 'ready',
  record: 'recording',
  result: 'finished',
};

const STEP_END: Record<MeterStep, MeterState['phase']> = {
  microphone: 'checking',
  placement: 'ready',
  record: 'stopping',
  result: 'finished',
};

export function stepStatus(state: MeterState, step: MeterStep): StepStatus {
  // A failure can happen anywhere; it leaves every step undone so the owner starts over.
  if (state.phase === 'failed') return step === 'microphone' ? 'active' : 'todo';
  const at = ORDER.indexOf(state.phase);
  if (at < ORDER.indexOf(STEP_START[step])) return 'todo';
  if (at > ORDER.indexOf(STEP_END[step])) return 'done';
  return 'active';
}

/** Turn a microphone error into a sentence the owner can act on. */
export function describeMicrophoneError(error: unknown): string {
  const name = error instanceof DOMException || error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'The browser did not allow the microphone. Allow it in the site settings, then try again.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'No microphone was found on this device.';
  }
  if (name === 'NotReadableError' || name === 'AbortError') {
    return 'The microphone is in use by another app. Close that app, then try again.';
  }
  return error instanceof Error && error.message !== '' ? error.message : 'The microphone could not be opened.';
}
