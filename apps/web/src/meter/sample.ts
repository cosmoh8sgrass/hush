import { makeTestPlan, syntheticRecording } from '@u1-hush/acoustics';
import { abOutcome, type Outcome } from './outcome';

/**
 * A made-up A/B recording put through the real analysis, so a visitor without a printer
 * can see what a result looks like. Its numbers describe nothing: they are what the
 * generator was told to make.
 */
export function sampleOutcome(): Outcome {
  const lead = 300;
  const offsetSeconds = 75;
  const stretch = 1.02;
  const plan = makeTestPlan({ blocks: 12, leadSeconds: lead, seed: 7 });
  const recording = syntheticRecording({
    plan,
    offsetSeconds,
    stretch,
    normalDb: -38,
    quietDb: -43,
    backgroundDb: -62,
    noiseDb: 1.5,
    noiseCorrelationSeconds: 4,
    blockSigmaDb: 0.8,
    thumpsPerMinute: { normal: 5, quiet: 1.5 },
    highBandExtraDb: 4,
    seed: 11,
  });
  // What an owner's one tap gives: the first layer, seen three seconds late.
  recording.sync = [{ planSeconds: lead, recordingSeconds: offsetSeconds + stretch * lead + 3 }];
  return abOutcome(recording, plan);
}
