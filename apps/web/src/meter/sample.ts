import { gaussianFrom, makeTestPlan, seededRandom, syntheticRecording, type Recording } from '@u1-hush/acoustics';
import { speedCheckFile } from '@u1-hush/core';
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

/** A made-up speed check: louder with speed, with a ring around 150 mm/s that no printer was asked about. With a made-up mat the ring is gone and the rest is 3 dB quieter. */
export function sampleSpeeds(onMat = false): Recording {
  const { plan } = speedCheckFile();
  const room = syntheticRecording({ plan, offsetSeconds: 42, stretch: 1, normalDb: -90, quietDb: -90, fanDb: -58, noiseDb: 0.8, seed: onMat ? 8 : 3 });
  const less = onMat ? 3 : 0;
  // No two runs of a move are equally loud.
  const chance = gaussianFrom(seededRandom(onMat ? 21 : 20));
  const run = new Map(plan.segments.map((s) => [s, 0.3 * chance()]));
  const energy = (db: number): number => 10 ** (db / 10);
  const own = (step: string): number => {
    const [kind, value] = [step.split('-')[0], Number(step.split('-')[1])];
    if (kind === 'speed') return -36 - less + 31 * Math.log10(value / 500) + (onMat ? 1 : 9) * Math.exp(-(((value - 150) / 14) ** 2));
    return kind === 'accel' ? -40 - less + 7 * Math.log10(value / 10_000) : -Infinity;
  };
  const levels = room.levels.map((db, i) => {
    const at = i * room.frameSeconds - 42;
    const step = plan.segments.find((s) => at >= s.start && at < s.end);
    // The made-up room wanders, and so do the moves.
    return step ? 10 * Math.log10(energy(db) + energy(own(step.level) + run.get(step)! + (db + 58) / 2)) : db;
  });
  return { ...room, levels, plan };
}
