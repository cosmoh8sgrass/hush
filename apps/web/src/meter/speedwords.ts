/** What the page says about a speed check. Kept apart from the components so the claims can be read, and tested, in one place. */
import { CHECKED_SPEEDS, type SpeedBand } from '@u1-hush/core';
import { readSpeedCheck, SYNTHETIC_PROCESSOR, type PlanTimeline, type Recording, type SpeedCheckResult } from '@u1-hush/acoustics';
import { formatNumber } from '../lib/format';

export interface SpeedOutcome {
  recording: Recording;
  /** Null when the check was not found in the recording. */
  result: SpeedCheckResult | null;
  /** Why the levels may not be compared with each other. Then nothing is advised. */
  spoiled: 'gain' | 'moved' | null;
  simulated: boolean;
}

export function speedOutcome(recording: Recording, plan: PlanTimeline): SpeedOutcome {
  const result = readSpeedCheck(recording, plan);
  return {
    recording,
    result,
    spoiled: recording.agcActive === true ? 'gain' : result?.moved ? 'moved' : null,
    simulated: recording.processor === SYNTHETIC_PROCESSOR,
  };
}

export interface SpeedBar {
  value: number;
  /** Above the printer standing still, dB. Never below zero: what the room hides cannot be told apart from it. */
  db: number;
  /** Louder than a faster speed. */
  loud: boolean;
  picked: boolean;
  unsure: boolean;
}

export function speedBars({ result, spoiled }: SpeedOutcome): SpeedBar[] {
  if (!result) return [];
  return result.speeds.map(({ value, db, unsure }) => ({
    value,
    db: Math.max(0, db - result.stillDb),
    loud: spoiled === null && result.loud.some((l) => l.speed === value),
    picked: spoiled === null && result.pick?.speed === value,
    unsure,
  }));
}

const beside = (speed: number, step: 1 | -1): number | undefined => CHECKED_SPEEDS[CHECKED_SPEEDS.findIndex((s) => s === speed) + step];

/** Loud speeds, neighbours together. */
function loudRuns(result: SpeedCheckResult): number[][] {
  const runs: number[][] = [];
  for (const { speed } of result.loud) {
    const last = runs.at(-1);
    if (last && last.at(-1) === beside(speed, -1)) last.push(speed);
    else runs.push([speed]);
  }
  return runs;
}

/** What to keep out of: from the speed below a loud stretch that was not loud to the one above it. */
export function loudBands({ result, spoiled }: SpeedOutcome): SpeedBand[] {
  if (!result || spoiled) return [];
  return loudRuns(result).flatMap((run) => {
    const [from, to] = [beside(run[0]!, -1), beside(run.at(-1)!, 1)];
    return from === undefined || to === undefined ? [] : [{ from, to }];
  });
}

/** Loud speeds as the owner reads them: "140 to 180 and 300". */
export function loudText(result: SpeedCheckResult): string {
  const runs = loudRuns(result);
  const words = runs.map((run) => (run.length > 1 ? `${run[0]} to ${run.at(-1)}` : String(run[0])));
  return words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : (words[0] ?? '');
}

const whole = (db: number): string => `${Math.round(db)} dB`;

export function speedHeadline({ result, spoiled }: SpeedOutcome): string {
  if (!result) return 'The check was not heard.';
  if (spoiled) return 'These levels cannot be compared.';
  const top = result.speeds.at(-1)!.value;
  if (!result.pick) return `No speed is clearly quieter than ${top} mm/s here.`;
  const { speed, dropDb, half } = result.pick;
  return half ? `${speed} mm/s is about half as loud as ${top}.` : `${speed} mm/s is ${whole(dropDb)} quieter than ${top}.`;
}

/** What follows from it, one sentence each. */
export function speedSentences({ result, spoiled }: SpeedOutcome): string[] {
  if (!result || spoiled) return [];
  const { speeds, loud, pick, accels, stillDb } = result;
  const top = speeds.at(-1)!;
  const lines: string[] = [];
  if (pick?.half) lines.push(`It is the fastest speed of the check that is at least 10 dB below ${top.value} mm/s, which sounds roughly half as loud.`);
  else if (pick) lines.push('No speed from 100 mm/s up was half as loud. This is the fastest of the quietest ones.');
  else lines.push('Either the travel speed matters little on this printer, or the room and the fans cover it.');
  if (loud.length > 0) {
    const worst = loud.reduce((a, b) => (b.byDb > a.byDb ? b : a));
    lines.push(`Loud for ${loud.length > 1 ? 'their' : 'its'} speed: ${loudText(result)} mm/s. ${worst.speed} mm/s is ${whole(worst.byDb)} louder than ${worst.fasterQuieter}, although it is slower.`);
  }
  const [hard, soft] = [accels[0], accels.at(-1)];
  if (hard && soft && hard !== soft) {
    const less = hard.db - soft.db;
    lines.push(
      less >= 2
        ? `Starting and stopping at ${formatNumber(soft.value)} instead of ${formatNumber(hard.value)} mm/s² took away ${whole(less)}, at the same speed.`
        : `How hard it starts and stops made no clear difference to the level. Knocks are short, so they can still be what wakes somebody up.`,
    );
  }
  if (top.db - stillDb < 10) lines.push(`Even ${top.value} mm/s was only ${whole(Math.max(0, top.db - stillDb))} above the printer standing still. In a quieter room, or with the phone closer, the check tells more.`);
  return lines;
}

/** What a reader must know before believing it. */
export function speedCautions({ result, spoiled }: SpeedOutcome): string[] {
  const lines: string[] = [];
  if (!result) return lines;
  if (spoiled === 'gain') lines.push('This browser kept automatic gain control on, which evens out loud and quiet. Try another browser or another phone.');
  if (spoiled === 'moved') lines.push('The phone was moved while the check ran. What it heard before and after is from two places. Run the check again.');
  if (result.clipped) lines.push('The microphone was overloaded, so the loudest speeds were louder than shown. Move the phone further away and run the check again.');
  const missed = [...result.missed.speeds.map((v) => `${v} mm/s`), ...result.missed.accels.map((v) => `${formatNumber(v)} mm/s²`)];
  if (missed.length > 0) lines.push(`The phone did not listen during ${missed.join(', ')}: its screen locked, or it was too busy. Run the check again to have all of them.`);
  const unsure = [...result.speeds.filter((s) => s.unsure).map((s) => `${s.value} mm/s`), ...result.accels.filter((s) => s.unsure).map((s) => `${formatNumber(s.value)} mm/s²`)];
  if (unsure.length > 0) lines.push(`Something else was heard during ${unsure.join(', ')}. The quieter of its two runs counts.`);
  lines.push('The toolhead moved in the air. In a print the extruder and the fans add their own noise, and a move is shorter.');
  lines.push('One phone in one spot of one room, not calibrated. The differences are real; the levels on their own mean nothing.');
  return lines;
}

/** Why the check may not have been heard. */
export const NOT_HEARD: readonly string[] = [
  'The check did not run to its end while the phone listened, or it ran at another speed than 100 %.',
  'The printer is in quiet mode, which holds the very speeds the check drives.',
  'The room is as loud as the moves, or the phone is too far away.',
  'The page went to the background, and the phone stopped listening.',
];

export function speedText(outcome: SpeedOutcome): string {
  const bars = speedBars(outcome);
  return [
    'Hush noise meter, speed check of a Snapmaker U1',
    ...(outcome.simulated ? ['SIMULATED. Not a printer, not a measurement.'] : []),
    speedHeadline(outcome),
    ...speedSentences(outcome),
    ...bars.map((b) => `${b.value} mm/s: ${b.db.toFixed(1)} dB above standing still${b.loud ? ', loud for its speed' : ''}${b.unsure ? ', unsure' : ''}`),
    ...speedCautions(outcome),
  ].join('\n');
}
