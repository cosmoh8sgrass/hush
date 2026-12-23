import type { AcquireCheckResult } from '@u1-hush/acoustics';
import type { Outcome } from './outcome';

/** A moment of the plan the owner saw on the printer, and when, in epoch milliseconds. */
export interface Mark {
  planSeconds: number;
  at: number;
}

/** Where a measurement with a plan stands. The page shows one view per phase. */
export type PlanFlow =
  | { phase: 'place' }
  | { phase: 'opening' }
  | { phase: 'checking' }
  /** `shake`: how much the phone shook then, m/s²; null when it has no sensor. */
  | { phase: 'checked'; check: AcquireCheckResult; shake: number | null }
  | { phase: 'starting' }
  /** `marks` in the order they were tapped. Empty until the first layer starts. */
  | { phase: 'recording'; startedAt: number; marks: Mark[] }
  | { phase: 'analysing' }
  /** `outcome` is null when the measurement is not a comparison and keeps its own result. */
  | { phase: 'done'; outcome: Outcome | null }
  | { phase: 'failed'; message: string };

export type FlowEvent =
  | { type: 'open' }
  | { type: 'opened' }
  | { type: 'checked'; check: AcquireCheckResult; shake: number | null }
  | { type: 'start' }
  | { type: 'started'; at: number }
  | { type: 'mark'; mark: Mark }
  | { type: 'undo-mark' }
  | { type: 'stop' }
  | { type: 'analysed'; outcome: Outcome | null }
  | { type: 'failed'; message: string }
  | { type: 'reset' };

export const FIRST_STEP: PlanFlow = { phase: 'place' };

/**
 * Async work reports back through events, and an event that no longer fits the phase is
 * dropped: a self-test that ends after the owner started over must not reopen the flow.
 */
export function flowReducer(state: PlanFlow, event: FlowEvent): PlanFlow {
  switch (event.type) {
    case 'reset':
      return FIRST_STEP;
    case 'failed':
      return { phase: 'failed', message: event.message };
    case 'open':
      return state.phase === 'place' || state.phase === 'checked' || state.phase === 'failed' ? { phase: 'opening' } : state;
    case 'opened':
      return state.phase === 'opening' ? { phase: 'checking' } : state;
    case 'checked':
      return state.phase === 'checking' ? { phase: 'checked', check: event.check, shake: event.shake } : state;
    case 'start':
      return state.phase === 'checked' ? { phase: 'starting' } : state;
    case 'started':
      return state.phase === 'starting' ? { phase: 'recording', startedAt: event.at, marks: [] } : state;
    case 'mark': {
      if (state.phase !== 'recording') return state;
      const last = state.marks[state.marks.length - 1];
      // The page offers only later moments of the plan; a double tap would otherwise add the same one twice.
      if (last && event.mark.planSeconds <= last.planSeconds) return state;
      return { ...state, marks: [...state.marks, event.mark] };
    }
    case 'undo-mark':
      return state.phase === 'recording' ? { ...state, marks: state.marks.slice(0, -1) } : state;
    case 'stop':
      return state.phase === 'recording' ? { phase: 'analysing' } : state;
    case 'analysed':
      return state.phase === 'analysing' ? { phase: 'done', outcome: event.outcome } : state;
  }
}

export type StepStatus = 'todo' | 'active' | 'done';
export type FlowStep = 'place' | 'check' | 'record' | 'result';

const STEP_OF: Record<PlanFlow['phase'], FlowStep> = {
  place: 'place',
  opening: 'check',
  checking: 'check',
  checked: 'check',
  starting: 'record',
  recording: 'record',
  analysing: 'result',
  done: 'result',
  failed: 'place',
};

const ORDER: FlowStep[] = ['place', 'check', 'record', 'result'];

export function stepStatus(state: PlanFlow, step: FlowStep): StepStatus {
  const at = ORDER.indexOf(STEP_OF[state.phase]);
  const index = ORDER.indexOf(step);
  if (index < at) return 'done';
  return index === at ? 'active' : 'todo';
}
