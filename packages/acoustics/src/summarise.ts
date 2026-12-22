/**
 * Turns a result into the words shown on the result card. Plain statements
 * only: what was measured, how sure it is, and what limits it.
 */

import { AUDIBLE_DIFFERENCE_DB, type ABReason, type ABResult, type ABSpectra } from './ab.js';
import type { CompareReason, ComparisonResult } from './compare.js';
import type { ConditionStats } from './frames.js';

export interface Summary {
  headline: string;
  /** Everything below the headline in reading order: `notes`, then `cautions`. */
  lines: string[];
  /** What was measured and how: levels, counts, timing, background. */
  notes: string[];
  /** Why the result is weaker than a solid one, or why there is none. Empty for a solid result from a browser that confirmed gain control off. */
  cautions: string[];
  /** 'good': a solid, audible difference. 'weak': measured, with reservations. 'invalid': no usable measurement. */
  verdictLevel: 'good' | 'weak' | 'invalid';
}

function summary(headline: string, notes: string[], cautions: string[], verdictLevel: Summary['verdictLevel']): Summary {
  return { headline, lines: [...notes, ...cautions], notes, cautions, verdictLevel };
}

const one = (value: number) => {
  const text = Math.abs(value).toFixed(1);
  // "-0.0" would read as a difference where there is none.
  return value < 0 && Number(text) !== 0 ? `-${text}` : text;
};

function hertz(value: number): string {
  if (value >= 1000) {
    const k = value / 1000;
    return `${Number.isInteger(k) ? k.toFixed(0) : k.toFixed(k < 10 ? 2 : 1).replace(/0+$/, '').replace(/\.$/, '')} kHz`;
  }
  return `${Math.round(value)} Hz`;
}

function duration(seconds: number): string {
  const s = Math.round(Math.abs(seconds));
  if (s < 90) return `${s} s`;
  const minutes = Math.floor(s / 60);
  const rest = s % 60;
  return rest === 0 ? `${minutes} min` : `${minutes} min ${rest} s`;
}

function plural(count: number, noun: string, many = `${noun}s`): string {
  return `${count} ${count === 1 ? noun : many}`;
}

const AB_REASON_TEXT: Record<ABReason, string> = {
  'too-short': 'The recording covers too little of the plan to compare blocks. Record the whole print, starting before it begins.',
  'not-aligned':
    'Either quiet mode made no measurable difference, or the recording does not belong to this plan. The sound alone cannot tell these two cases apart.',
  'few-blocks': 'Only a few block pairs were recorded, so the interval is wide. A longer print with more switches gives a firmer answer.',
  'interval-includes-zero': 'The 95 % interval includes zero, so this recording does not show a difference either way.',
  'below-audible': `The 95 % interval reaches below ${AUDIBLE_DIFFERENCE_DB} dB, about the smallest change most people can hear, so the difference may not be audible.`,
  'near-background':
    'The quieter blocks were less than 3 dB above the background noise of the room. The printer itself changed by more than the figure shown; a quieter room would show how much.',
  clipping: 'The microphone was overloaded during part of the print, which flattens loud moments. Move the phone further away and measure again.',
  'agc-on': 'The browser kept automatic gain control on. It evens out loud and quiet, so the real difference is larger than measured.',
  'agc-suspected':
    'Inside each block the level drifted back towards the other condition, which is what automatic gain control does. The real difference is probably larger than measured.',
  'order-unconfirmed':
    'The blocks are so evenly spaced that the recording fits nearly as well shifted by one block, with normal and quiet swapped. The result assumes the quieter blocks were the quiet ones. Starting the meter before the print, or a plan with uneven block lengths, removes the doubt.',
  'quiet-louder': 'This is the opposite of what quiet mode is meant to do. Check that the plan belongs to this print before reading anything into it.',
  'many-outliers': 'More than a tenth of the recording was set aside as noise from something other than the printer. A quieter time of day would give a cleaner reading.',
  'marks-disagree': 'The moments tapped during the print do not fit the plan: they are out of order, or too close together or too far apart.',
  'single-mark':
    'Only the first layer was tapped, and the print went on for more than half an hour. If it ran slower or faster than planned, the blocks were heard slightly out of place and the real difference is larger than measured. A second tap in the later half removes the doubt.',
  'phone-moved':
    'The phone was moved during the print. A phone hears another level in another place, so the blocks in which it moved were left out and none were compared across a move. The figure is an average over the places it lay in.',
  'step-wrong':
    'In the speaker test this phone did not hear a step in loudness as large as it was, so something in it changes loud and quiet. A difference measured with it is not the real one.',
  'marginal-fit': 'The block pattern only just stands out from the rest of the recording, so the timing, and with it the figure, is less certain than the interval suggests.',
};

const AGC_UNKNOWN_TEXT =
  'This browser did not say whether automatic gain control was off. Gain control evens out loud and quiet and can hide a real difference completely.';

/** Said instead, when the phone was asked with a step of known size and heard it whole. */
const agcTested = (heardDb: number, playedDb: number): string =>
  `This browser did not say whether automatic gain control was off, but the speaker test found none: the phone heard a step of ${playedDb} dB from its own speaker as ${one(heardDb)} dB.`;

const COMPARE_REASON_TEXT: Record<CompareReason, string> = {
  'too-short': 'At least one of the recordings is under a minute long. Record a few minutes of each.',
  'interval-includes-zero': AB_REASON_TEXT['interval-includes-zero'],
  'below-audible': AB_REASON_TEXT['below-audible'],
  'background-unknown':
    'No background level was measured, so a change in the room between the two recordings cannot be ruled out. The interleaved A/B test does not have this weakness.',
  'background-close':
    'The quieter recording was less than 10 dB above the background noise, so a change in the room between the two recordings could account for part of the difference.',
  'near-background': AB_REASON_TEXT['near-background'].replace('blocks were', 'recording was'),
  clipping: AB_REASON_TEXT.clipping,
  'agc-on': AB_REASON_TEXT['agc-on'],
  'step-wrong': AB_REASON_TEXT['step-wrong'],
  'setup-differs': 'The two recordings were made with different microphone settings, so their levels are not directly comparable.',
  'quiet-louder': 'The recording labelled quiet was the louder one. Check that the two were not swapped.',
};

function levelsLine(normal: ConditionStats, quiet: ConditionStats, noun: string): string {
  return `Normal ${noun} averaged ${one(normal.leqDb)} dBFS(A) and quiet ${noun} ${one(quiet.leqDb)} dBFS(A). These are levels relative to the phone's own full scale, not sound pressure levels; only the difference carries over to other phones.`;
}

function energyAndLoudnessLines(differenceDb: number): string[] {
  const ratio = Math.pow(10, differenceDb / 10);
  const lessLoud = Math.round((1 - Math.pow(2, -differenceDb / 10)) * 20) * 5;
  return [
    `In energy terms the microphone received ${ratio >= 10 ? ratio.toFixed(0) : ratio.toFixed(1)} times less sound in quiet mode.`,
    `A drop of 10 dB is commonly heard as about half as loud. By that rule of thumb this is roughly ${lessLoud} % less loud, though how loud a sound seems differs between listeners and depends on its character.`,
  ];
}

function percentileLine(d: { l10Db: number; l50Db: number; l90Db: number }): string {
  return `Loud moments (L10) changed by ${one(d.l10Db)} dB, the typical level (L50) by ${one(d.l50Db)} dB and the quiet floor (L90) by ${one(d.l90Db)} dB. Positive means quieter in quiet mode.`;
}

function impulseLine(normal: ConditionStats, quiet: ConditionStats): string | null {
  if (!normal.impulses || !quiet.impulses) return null;
  if (normal.impulses.count + quiet.impulses.count === 0) return 'No knocks stood out in either condition.';
  return `Knocks: ${one(normal.impulses.perMinute)} per minute in normal printing (${normal.impulses.count} counted) and ${one(quiet.impulses.perMinute)} per minute in quiet printing (${quiet.impulses.count} counted).`;
}

function toneLine(normal: ConditionStats, quiet: ConditionStats): string | null {
  if (!normal.tones || !quiet.tones) return null;
  const pct = (f: number) => `${Math.round(f * 100)} %`;
  if (normal.tones.fraction < 0.05 && quiet.tones.fraction < 0.05) return null;
  const where = normal.tones.fraction >= quiet.tones.fraction ? normal.tones.medianHz : quiet.tones.medianHz;
  return `A whine stood out from the noise in ${pct(normal.tones.fraction)} of normal seconds and ${pct(quiet.tones.fraction)} of quiet seconds, typically near ${hertz(where)}.`;
}

function bandLine(spectra: ABSpectra | null): string | null {
  if (!spectra || spectra.top.length === 0) return null;
  const parts = spectra.top.filter((b) => b.reductionDb > 0).map((b) => `${one(b.reductionDb)} dB at ${hertz(b.centreHz)}`);
  if (parts.length === 0) return 'No third-octave band that carries the sound got quieter.';
  return `Largest reductions by frequency band: ${parts.join(', ')}.`;
}

function summariseAB(result: ABResult): Summary {
  const lines: string[] = [];
  const cautions: string[] = [];
  const a = result.alignment;
  const step = result.stepTest;
  const sayUnknown = (caution: string): void => {
    if (step?.verdict === 'true' && step.heardDb !== null) lines.push(agcTested(step.heardDb, step.playedDb));
    else cautions.push(caution);
  };

  if (result.status === 'too-short') {
    return summary('The recording is too short for this plan', [], [AB_REASON_TEXT['too-short']], 'invalid');
  }
  if (result.reasons.includes('marks-disagree')) {
    return summary('The taps do not fit the plan', [], [AB_REASON_TEXT['marks-disagree']], 'invalid');
  }
  if (result.status === 'not-aligned' || !result.difference || !result.normal || !result.quiet || !a) {
    if (a?.search) {
      lines.push(
        `The best fit of the plan to the recording showed a difference of ${one(a.contrastDb)} dB, which is ${one(a.search.ratio)} times what the noise in the recording produces by chance. At least ${one(result.settings.alignmentRatio)} times is required.`,
      );
    }
    if (result.reasons.includes('step-wrong')) cautions.push(AB_REASON_TEXT['step-wrong']);
    if (result.reasons.includes('agc-suspected')) {
      cautions.push(AB_REASON_TEXT['agc-suspected'].replace('The real difference is probably larger than measured.', 'No trustworthy figure can be taken from this recording.'));
      return summary('The recording follows the plan, but not as clean blocks', lines, cautions, 'invalid');
    }
    cautions.push(AB_REASON_TEXT['not-aligned']);
    if (result.agcActive === true) cautions.push(AB_REASON_TEXT['agc-on'].replace('so the real difference is larger than measured', 'and can hide a real difference completely'));
    else if (result.agcActive === 'unknown') sayUnknown(AGC_UNKNOWN_TEXT);
    return summary('No measurable difference between normal and quiet blocks', lines, cautions, 'invalid');
  }

  const d = result.difference;
  const louder = result.flags.quietLouder;
  const size = Math.abs(d.meanDb);
  const lo = louder ? -d.ci95[1] : d.ci95[0];
  const hi = louder ? -d.ci95[0] : d.ci95[1];
  // When the block order could not be confirmed the direction is an assumption, and the headline must not state it as a finding.
  const headline = result.reasons.includes('interval-includes-zero') && a.timing !== 'sound'
    ? `No clear difference: quiet blocks were ${one(size)} dB(A) ${d.meanDb < 0 ? 'louder' : 'lower'}, and the 95 % interval of normal minus quiet, ${one(d.ci95[0])} to ${one(d.ci95[1])}, includes zero (${plural(d.n, 'block pair')})`
    : result.flags.orderConfirmed
    ? `Quiet blocks were ${one(size)} dB(A) ${louder ? 'louder' : 'lower'} (95 % interval ${one(lo)} to ${one(hi)}, ${plural(d.n, 'block pair')})`
    : `Levels alternated by ${one(size)} dB(A) in step with the plan (95 % interval ${one(lo)} to ${one(hi)}, ${plural(d.n, 'block pair')}); which blocks were the quiet ones could not be confirmed`;

  lines.push(levelsLine(result.normal, result.quiet, 'blocks'));
  // Loudness is only talked about once the whole interval is above what can be heard.
  if (!louder && lo >= AUDIBLE_DIFFERENCE_DB) lines.push(...energyAndLoudnessLines(d.meanDb));
  if (result.percentileDifference) lines.push(percentileLine(result.percentileDifference));
  const impulses = impulseLine(result.normal, result.quiet);
  if (impulses) lines.push(impulses);
  const tones = toneLine(result.normal, result.quiet);
  if (tones) lines.push(tones);
  const bands = bandLine(result.spectra);
  if (bands) lines.push(bands);

  const pace = Math.abs(a.stretch - 1) < 0.005 ? 'kept to the planned pace' : `ran ${one(Math.abs(a.stretch - 1) * 100)} % ${a.stretch > 1 ? 'slower' : 'faster'} than planned`;
  const start = a.offsetSeconds >= 0 ? `The print began ${duration(a.offsetSeconds)} into the recording` : `The recording began ${duration(a.offsetSeconds)} into the print`;
  if (a.timing === 'hand') {
    lines.push(`The printer was switched by hand during one print. ${plural(result.normal.blocks, 'normal stretch', 'normal stretches')} and ${plural(result.quiet.blocks, 'quiet stretch', 'quiet stretches')} were compared, each with its neighbours. The seconds after each switch are left out.`);
  } else lines.push(`${start} and ${pace}. ${plural(result.normal.blocks, 'normal block')} and ${plural(result.quiet.blocks, 'quiet block')} were used, leaving out ${one(result.settings.guardSeconds)} s around each switch.`);

  const discarded = result.normal.discardedSeconds + result.quiet.discardedSeconds;
  if (discarded > 0) {
    lines.push(`${duration(discarded)} of sound far louder than its surroundings (more than ${one(result.outliers.thresholdDb)} dB above the surrounding minute) were left out as not coming from the printer.`);
  }
  if (result.background) {
    const from = result.background.source === 'given' ? 'measured with the printer idle' : 'taken from the recording before and after the print';
    lines.push(`Background noise, ${from}, was ${one(result.background.db)} dBFS(A), ${one(result.background.quietExcessDb)} dB below the quieter blocks.`);
    if (result.background.corrected && result.flags.aboveBackground === true) {
      lines.push(`With the background removed the difference is ${one(result.background.corrected.differenceDb)} dB.`);
    }
  } else {
    lines.push('No background level was available, so it is not known how close the quiet blocks came to the noise of the room.');
  }
  for (const reason of result.reasons) cautions.push(AB_REASON_TEXT[reason]);
  if (result.agcActive === 'unknown') sayUnknown(AGC_UNKNOWN_TEXT.replace('can hide a real difference completely', 'makes differences read smaller than they are'));

  return summary(headline, lines, cautions, result.confidence === 'high' ? 'good' : 'weak');
}

function summariseComparison(result: ComparisonResult): Summary {
  if (result.status === 'too-short' || !result.difference || !result.normal || !result.quiet) {
    return summary('The recordings are too short to compare', [], [COMPARE_REASON_TEXT['too-short']], 'invalid');
  }
  const d = result.difference;
  const louder = result.flags.quietLouder;
  const lo = louder ? -d.ci95[1] : d.ci95[0];
  const hi = louder ? -d.ci95[0] : d.ci95[1];
  const headline = `The quiet recording was ${one(Math.abs(d.meanDb))} dB(A) ${louder ? 'louder' : 'lower'} (95 % interval ${one(lo)} to ${one(hi)})`;
  const lines: string[] = [levelsLine(result.normal, result.quiet, 'printing')];
  lines.push(
    `The interval comes from how much each recording varies within itself (${d.chunksNormal} and ${d.chunksQuiet} half-minute stretches). It does not cover anything that changed between the two recordings.`,
  );
  if (!louder && lo >= AUDIBLE_DIFFERENCE_DB) lines.push(...energyAndLoudnessLines(d.meanDb));
  if (result.percentileDifference) lines.push(percentileLine(result.percentileDifference));
  const impulses = impulseLine(result.normal, result.quiet);
  if (impulses) lines.push(impulses);
  const tones = toneLine(result.normal, result.quiet);
  if (tones) lines.push(tones);
  const bands = bandLine(result.spectra);
  if (bands) lines.push(bands);
  return summary(headline, lines, result.reasons.map((reason) => COMPARE_REASON_TEXT[reason]), result.confidence === 'high' ? 'good' : 'weak');
}

/** Headline, supporting lines and a verdict level for a result of `analyzeAB` or `compareTwoRecordings`. */
export function summarise(result: ABResult | ComparisonResult): Summary {
  return result.kind === 'ab' ? summariseAB(result) : summariseComparison(result);
}
