/**
 * Everything the result card shows, computed once from the recordings. Pure, so the
 * wording and the rule about when a figure may be shown are covered by tests.
 */
import {
  abOptionsForPlan,
  analyzeAB,
  compareTwoRecordings,
  encodeResult,
  exportRecording,
  HUSH_VERSION,
  importRecording,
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

/**
 * The recording as its file holds it. The file rounds levels and times, so a figure worked out
 * from anything finer could differ from the one its reader gets.
 */
const asSaved = (recording: Recording): Recording => importRecording(exportRecording(recording));

export function abOutcome(live: Recording, plan: PlanTimeline): Outcome {
  const recording = asSaved(live);
  return finish(analyzeAB(recording, plan, abOptionsForPlan(plan)), [recording], plan);
}

export function compareOutcome(liveNormal: Recording, liveQuiet: Recording, backgroundDb: number | null): Outcome {
  const normal = asSaved(liveNormal);
  const quiet = asSaved(liveQuiet);
  const result = compareTwoRecordings(normal, quiet, backgroundDb === null ? {} : { backgroundDb });
  return finish(result, [normal, quiet], null);
}
