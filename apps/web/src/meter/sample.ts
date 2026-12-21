import { makeTestPlan, syntheticRecording } from '@u1-hush/acoustics';
import { abOutcome, type Outcome } from './outcome';

/**
 * A made-up A/B recording put through the real analysis, so a visitor without a printer
 * can see what a result looks like. Its numbers describe nothing: they are what the
 * generator was told to make.
 */
export function sampleOutcome(): Outcome {
  const plan = makeTestPlan({ blocks: 22, seed: 7 });
  const recording = syntheticRecording({
    plan,
    offsetSeconds: 75,
    stretch: 1.04,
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
  return abOutcome(recording, plan);
}
