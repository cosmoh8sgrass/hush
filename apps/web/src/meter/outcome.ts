/**
 * Everything the result card shows, computed once from the recordings. Pure, so the
 * wording and the rule about when a figure may be shown are covered by tests.
 */
import {
  abOptionsForPlan,
  analyzeAB,
  compareTwoRecordings,
  encodeResult,
  HUSH_VERSION,
  judge,
  shareResult,
  summarise,
  SYNTHETIC_PROCESSOR,
  type ABResult,
  type ComparisonResult,
  type PlanTimeline,
  type Recording,
  type SharedResult,
  type Summary,
  type Verdict,
} from '@u1-hush/acoustics';

export interface Outcome {
  result: ABResult | ComparisonResult;
  verdict: Verdict;
  summary: Summary;
  /** One recording for an A/B test; normal, then quiet, for two recordings. */
  recordings: Recording[];
  plan: PlanTimeline | null;
  /** Made up by the page or a script, not heard by a microphone. */
  simulated: boolean;
  shared: SharedResult;
  /** The compact result code, `hr1~…`. */
  code: string;
}

function finish(result: ABResult | ComparisonResult, recordings: Recording[], plan: PlanTimeline | null): Outcome {
  const verdict = judge(result, recordings);
  const shared = shareResult({ result, verdict, recordings, hushVersion: HUSH_VERSION, plan: plan ?? undefined });
  return {
    result,
    verdict,
    summary: summarise(result),
    recordings,
    plan,
    simulated: recordings.some((r) => r.processor === SYNTHETIC_PROCESSOR),
    shared,
    code: encodeResult(shared),
  };
}

export function abOutcome(recording: Recording, plan: PlanTimeline): Outcome {
  return finish(analyzeAB(recording, plan, abOptionsForPlan(plan)), [recording], plan);
}

export function compareOutcome(normal: Recording, quiet: Recording, backgroundDb: number | null): Outcome {
  const result = compareTwoRecordings(normal, quiet, backgroundDb === null ? {} : { backgroundDb });
  return finish(result, [normal, quiet], null);
}
