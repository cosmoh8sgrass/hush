/**
 * Everything the result card shows, computed once from the recordings. Pure, so the
 * wording and the rule about when a figure may be shown are covered by tests.
 */
import {
  abOptionsForPlan,
  analyzeAB,
  compareKnocks,
  compareLevels,
  compareTwoRecordings,
  encodeResult,
  exportRecording,
  HUSH_VERSION,
  importRecording,
  judge,
  kindsOfConditions,
  shareResult,
  soundKinds,
  summarise,
  SYNTHETIC_PROCESSOR,
  type ABResult,
  type ComparisonResult,
  type KindSplit,
  type KnockComparison,
  type LevelsResult,
  type PlanTimeline,
  type Recording,
  type SharedResult,
  type Summary,
  type Verdict,
} from '@u1-hush/acoustics';
import { QUIET_LEVELS } from '../lib/levels';

export interface Outcome {
  result: ABResult | ComparisonResult;
  verdict: Verdict;
  summary: Summary;
  /** One recording for an A/B test; normal, then quiet, for two recordings. */
  recordings: Recording[];
  plan: PlanTimeline | null;
  /** What the sound was made of. Null when there is no figure, or too little sound to split. */
  kinds: { normal: KindSplit; quiet: KindSplit } | null;
  /** Null when there is no figure, and for two separate recordings, which have no blocks to compare. */
  knocks: KnockComparison | null;
  /** Which level was enough, from a print that tried several. Null for one level, and when there is no figure. */
  levels: LevelsResult | null;
  /** Made up by the page or a script, not heard by a microphone. */
  simulated: boolean;
  shared: SharedResult;
  /** The compact result code, `hr1~…`. */
  code: string;
}

function kindsOf(result: ABResult | ComparisonResult, recordings: Recording[]): Outcome['kinds'] {
  if (result.kind === 'ab') return kindsOfConditions(recordings[0]!, result);
  const [normal, quiet] = recordings.map((recording) => soundKinds(recording));
  return normal && quiet ? { normal, quiet } : null;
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
    kinds: verdict.figure ? kindsOf(result, recordings) : null,
    knocks: verdict.figure && result.kind === 'ab' ? compareKnocks(recordings[0]!, result) : null,
    levels: verdict.figure && result.kind === 'ab' ? compareLevels(result, QUIET_LEVELS) : null,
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
