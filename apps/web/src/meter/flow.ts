import type { AcquireCheckResult } from '@u1-hush/acoustics';
import type { Outcome } from './outcome';

/** Where a measurement with a plan stands. The page shows one view per phase. */
export type PlanFlow =
  | { phase: 'place' }
  | { phase: 'opening' }
  | { phase: 'checking' }
  | { phase: 'checked'; check: AcquireCheckResult }
  | { phase: 'starting' }
  /** `printAt` is when the owner said the print started; until then the plan clock runs from `startedAt`. */
  | { phase: 'recording'; startedAt: number; printAt: number | null }
  | { phase: 'analysing' }
  | { phase: 'done'; outcome: Outcome }
  | { phase: 'failed'; message: string };

export type FlowEvent =
  | { type: 'open' }
  | { type: 'opened' }
  | { type: 'checked'; check: AcquireCheckResult }
  | { type: 'start' }
  | { type: 'started'; at: number }
  | { type: 'print-started'; at: number }
  | { type: 'stop' }
  | { type: 'analysed'; outcome: Outcome }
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
      return state.phase === 'checking' ? { phase: 'checked', check: event.check } : state;
    case 'start':
      return state.phase === 'checked' ? { phase: 'starting' } : state;
    case 'started':
      return state.phase === 'starting' ? { phase: 'recording', startedAt: event.at, printAt: null } : state;
    case 'print-started':
      return state.phase === 'recording' ? { ...state, printAt: event.at } : state;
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
