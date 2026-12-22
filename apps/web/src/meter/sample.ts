import { makeTestPlan, syntheticRecording } from '@u1-hush/acoustics';
import { abOutcome, type Outcome } from './outcome';

/**
 * A made-up A/B recording put through the real analysis, so a visitor without a printer
 * can see what a result looks like. Its numbers describe nothing: they are what the
 * generator was told to make.
 */
export function sampleOutcome(): Outcome {
  // The shape of the one-colour test print: seven minutes of heating, then 11 blocks in 18 minutes.
  const lead = 420;
  const offsetSeconds = 75;
  const stretch = 1;
  const plan = makeTestPlan({ blocks: 11, minSeconds: 50, maxSeconds: 145, leadSeconds: lead, seed: 7 });
  const recording = syntheticRecording({
    plan,
    offsetSeconds,
    stretch,
    normalDb: -38,
    quietDb: -45.5,
    fanDb: -46.5,
    stopsPerMinute: 4,
    toneHz: { normal: [2300, 3500], quiet: [950, 1400] },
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
