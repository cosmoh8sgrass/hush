/**
 * Everything the meter says in words. Kept apart from the components so the sentences
 * that decide what an owner believes can be read, and tested, in one place.
 */
import { bendsLevels, HUSH_VERSION, type AcquireCheckResult, type Blocker, type ProcessingState, type StepTest } from '@u1-hush/acoustics';
import { formatDuration } from '../lib/format';
import { levelLines, levelsHeadline } from './levelwords';
import type { Outcome } from './outcome';
import { heardAs, stepTestWords } from './steptest';

const MINUS = '\u2212';

/** "−5.0", "+1.2", "0.0". `ascii` for text that is pasted elsewhere. */
export function signed(value: number, digits = 1, ascii = false): string {
  const text = Math.abs(value).toFixed(digits);
  if (Number(text) === 0) return text;
  return `${value < 0 ? (ascii ? '-' : MINUS) : '+'}${text}`;
}

/** The two ends of an interval, with a second decimal when one would show them as equal. */
export function interval(ci95: [number, number], ascii = false): [string, string] {
  const digits = Math.abs(ci95[1] - ci95[0]) < 0.2 ? 2 : 1;
  return [signed(ci95[0], digits, ascii), signed(ci95[1], digits, ascii)];
}

/** A level relative to the phone's full scale: always negative, so no plus sign. */
export function level(value: number, ascii = false): string {
  const text = value.toFixed(1);
  return ascii ? text : text.replace('-', MINUS);
}

export interface CheckAdvice {
  /** False when a recording made now would not give a result. */
  ready: boolean;
  /** What is wrong, each with what to do about it. */
  problems: string[];
  /** What the owner should know that does not stop a measurement. */
  notes: string[];
}

/** A knock is easily 10 dB above the sound around it. */
const HEADROOM_DB = 12;
/** Voices and music swing this far within seconds. A printer can too, when it stops between moves. */
const UNSTEADY_DB = 10;
/** Above what the rounding of the sensor alone can read as (see `StillnessWatch`), m/s². */
const SHAKING = 0.12;

/** `shake` from the motion sensor, m/s²; null when there is none. `test` from the speaker, when this phone has done it. */
export function checkAdvice(check: AcquireCheckResult, shake: number | null = null, test?: StepTest): CheckAdvice {
  const bent = bendsLevels(test);
  const tested = test?.verdict === 'true';
  const problems: string[] = [];
  const notes: string[] = [];
  if (check.silent) {
    problems.push(
      'No sound reaches the meter. Check that the browser may use the microphone, that the phone is not muted, and that no other app is recording.',
    );
  } else if (check.clipping) {
    problems.push('The sound is too loud for the microphone. Move the phone further from the printer, then check again.');
  } else if (check.tooQuiet) {
    problems.push('The sound is very faint. Take the phone out of a thick case, make sure nothing covers the microphone, or move it a little closer.');
  }
  const headroomDb = -20 * Math.log10(check.peak);
  if (!check.silent && !check.clipping && headroomDb < HEADROOM_DB) {
    notes.push(`The loudest instant came within ${Math.max(1, Math.round(headroomDb))} dB of what this microphone can take. A knock may overload it: move the phone further from the printer.`);
  }
  const swingDb = check.loudDb - check.floorDb;
  if (!check.silent && swingDb > UNSTEADY_DB) {
    notes.push(`The sound went up and down by ${Math.round(swingDb)} dB during the check. If that was a voice, music or traffic, wait for a quieter moment. If it was the printer, all is well.`);
  }
  if (shake !== null && shake > SHAKING) {
    notes.push('The phone does not lie still. Put it on something that does not stand on the same table or floorboard as the printer, and let go of it.');
  }
  if (check.agcActive === true) {
    problems.push(
      'This browser keeps automatic gain control on and would not turn it off. Gain control evens out loud and quiet, so the meter could not show a result. Try another browser or another phone.',
    );
  } else if (test && bent) {
    const words = stepTestWords(test);
    problems.push(`${words.title} ${words.text}`);
  } else if (check.agcActive === 'unknown' && !tested) {
    notes.push('This browser does not say whether automatic gain control is off. If it is on, the difference reads smaller than it is.');
  }
  if (check.noiseSuppressionActive === true) {
    notes.push('Noise suppression is on and the browser would not turn it off. It removes steady noise such as fans, so the difference may read smaller than it is.');
  } else if (check.noiseSuppressionActive === 'unknown' && !tested && !bent) {
    notes.push('This browser does not say whether noise suppression is off.');
  }
  if (check.echoCancellationActive === true) notes.push('Echo cancellation is on. On some phones it also turns on other voice processing.');
  return { ready: check.usable && check.agcActive !== true && !bent, problems, notes };
}

/** Why no figure is shown, and what to do next time. */
export function blockerText(blocker: Blocker, outcome: Outcome): string {
  switch (blocker) {
    case 'too-short':
      if (switchedByHand(outcome)) return 'The stretches hold too little sound. Do all of them again, and keep this page open.';
      return outcome.result.kind === 'ab'
        ? 'The recording covers too little of the plan. Record the whole print, starting before it begins.'
        : 'At least one recording is under a minute long. Record a few minutes of each print.';
    case 'not-aligned':
      return "The plan's pattern of quiet and normal blocks was not found in the sound. Either quiet mode made no difference this phone could hear, or this recording is not of this print. The sound alone cannot tell which. Next time, tap when the first layer starts: the meter then knows the times and can give an answer either way.";
    case 'few-blocks':
      if (switchedByHand(outcome)) return 'Too few stretches could be used: four of each are needed. Do the test again, in a quiet moment.';
      return 'Too few blocks were recorded for a figure. Record the whole print, or use a longer one.';
    case 'order-unconfirmed':
      return 'The blocks are so evenly spaced that the meter cannot tell which ones were quiet.';
    case 'marks-disagree':
      return 'The taps do not fit this print: they are too close together or too far apart. Record again, or open the saved data with the right plan.';
    case 'marginal-fit':
      return 'The pattern only just stands out from the noise, so its timing, and any figure, would not be reliable.';
    case 'clipping':
      return 'The microphone was overloaded during the print. Move the phone further from the printer and record again.';
    case 'agc-on':
      return 'The browser kept automatic gain control on. It evens out loud and quiet, so any figure would be wrong. Try another browser or phone.';
    case 'agc-suspected':
      return 'Inside each block the level crept back towards the other one, which is what automatic gain control does. Any figure would be too small.';
    case 'step-wrong': {
      const test = outcome.recordings.map((r) => r.stepTest).find(bendsLevels);
      return `In the speaker test this phone heard ${test ? heardAs(test) : 'a step in the wrong size'}. Something in it changes loud and quiet, so any figure would be wrong. Try another browser or another phone.`;
    }
    case 'setup-differs':
      return 'The two recordings were made with different microphone settings, so their levels cannot be compared.';
    case 'phone-moved':
      return 'The phone was moved during the print. Each move costs the blocks around it, and too few were left. Leave the phone where it is until the end.';
    case 'gaps':
      return `The phone stopped listening for ${formatDuration(outcome.verdict.missingSeconds)}, more than a tenth of the recording. Keep the screen on and this page in front for the whole print.`;
  }
}

/** The result in one line, for a list of earlier ones. */
export function headline(outcome: Outcome): string {
  const { figure } = outcome.verdict;
  if (!figure) return 'Cannot tell';
  if (outcome.levels) return levelsHeadline(outcome.levels);
  const [low, high] = interval(figure.ci95);
  return `${signed(figure.quietMinusNormalDb)} dB (${low} to ${high})${includesZero(figure) ? ', no clear difference' : ''}`;
}

/** Short names, for the pasted text. */
const BLOCKER_LABEL: Record<Blocker, string> = {
  'too-short': 'recording too short',
  'not-aligned': 'plan not found in the sound',
  'few-blocks': 'too few blocks',
  'order-unconfirmed': 'block order unclear',
  'marginal-fit': 'pattern too faint',
  'marks-disagree': 'taps do not fit the plan',
  clipping: 'microphone overloaded',
  'agc-on': 'gain control on',
  'agc-suspected': 'gain control suspected',
  'setup-differs': 'different microphone settings',
  'step-wrong': 'phone failed the speaker test',
  gaps: 'phone stopped listening',
  'phone-moved': 'phone was moved',
};

/** One sentence on how far the figure can be trusted. */
export function trustSentence(outcome: Outcome): string {
  const { verdict, result } = outcome;
  if (verdict.trust === 'none') return 'No figure: this recording cannot show the difference.';
  if (result.kind === 'two-recordings') {
    return verdict.trust === 'solid'
      ? 'Measured, with the room checked. Two separate prints can still differ for other reasons; an A/B test print is firmer.'
      : 'Rough. Two separate prints can differ for reasons other than quiet mode, see below.';
  }
  const byHand = switchedByHand(outcome);
  const pairs = `${result.difference?.n ?? 0} independent ${byHand ? 'pairs of stretches' : 'block pairs'}`;
  if (includesZero(verdict.figure)) {
    return `No clear difference. ${pairs} were compared, and the interval includes zero.${byHand ? ' A small difference can hide in a test this short; an A/B test print shows smaller ones.' : ''}`;
  }
  const timing = byHand ? 'The printer was switched back and forth during one print' : timedByTap(outcome) ? 'The blocks were timed by your tap' : 'The plan was found clearly in the sound';
  return verdict.trust === 'solid'
    ? `Solid. ${timing}, ${pairs} went into the figure, and the whole interval is more than 1 dB from zero.`
    : 'Measured, with reservations listed below. Treat the figure as rough.';
}

/** Whether the owner's taps placed the plan, instead of a search of the sound. */
export function timedByTap(outcome: Outcome): boolean {
  return outcome.result.kind === 'ab' && outcome.result.alignment?.timing === 'marks';
}

/** The quick test: the owner switched the printer during the print. */
export function switchedByHand(outcome: Outcome): boolean {
  return outcome.plan?.switchedByHand === true;
}

function includesZero(figure: Outcome['verdict']['figure']): boolean {
  return figure !== null && figure.ci95[0] <= 0 && figure.ci95[1] >= 0;
}

/** What the figure means in everyday terms. */
export function meaningSentence(outcome: Outcome): string {
  const { figure } = outcome.verdict;
  if (!figure) return '';
  const { quietMinusNormalDb, ci95 } = figure;
  if (includesZero(figure)) {
    const most = Math.max(Math.abs(ci95[0]), Math.abs(ci95[1])).toFixed(1);
    return `This recording does not show quiet mode changing the level. If there is a change, it is most likely smaller than ${most} dB.`;
  }
  const scale = '3 dB less is half the sound power; about 10 dB less sounds roughly half as loud.';
  if (quietMinusNormalDb > 0) {
    return switchedByHand(outcome)
      ? `The quiet stretches were louder than the normal ones, the opposite of what quiet mode is for. Check that the printer accepted the commands. For scale: ${scale}`
      : `The quiet blocks were louder than the normal ones, the opposite of what quiet mode is for. Check that the link belongs to this print. For scale: ${scale}`;
  }
  const share = Math.pow(10, quietMinusNormalDb / 10) * 100;
  const rounded = share >= 10 ? Math.round(share) : Math.round(share * 10) / 10;
  return `In quiet mode the phone picked up about ${rounded} % of the sound power of normal printing. For scale: ${scale}`;
}

const PLATFORM: Record<Outcome['shared']['capture']['platform'], string> = {
  android: 'Android',
  ios: 'iPhone or iPad',
  other: 'other',
};

function processingLine(agc: ProcessingState, ns: ProcessingState): string {
  if (agc === 'off' && ns === 'off') return 'off, confirmed by the browser';
  const part = (name: string, state: ProcessingState) => `${name} ${state === 'unknown' ? 'not reported' : state}`;
  return `${part('gain control', agc)}, ${part('noise suppression', ns)}`;
}

export function processingText(outcome: Outcome): string {
  return processingLine(outcome.shared.capture.agc, outcome.shared.capture.noiseSuppression);
}

/** Null when no recording comes from a phone that did the speaker test. */
export function speakerTestText(outcome: Outcome): string | null {
  const tests = outcome.recordings.map((r) => r.stepTest).filter((t) => t !== undefined);
  const test = tests.find(bendsLevels) ?? tests[0];
  return test ? `${test.playedDb} dB step heard as ${test.heardDb?.toFixed(1) ?? 'nothing'}${test.heardDb === null ? '' : ' dB'}` : null;
}

/** Closer than this to the room, the room is half of what was heard (see "near-background" in the analysis). */
const LOST_IN_ROOM_DB = 3;

/** The room with the printer idle, and how far printing stood above it: the figure that says whether the print can be made out where the phone lay. */
export function roomText(outcome: Outcome): string | null {
  const { backgroundDb, normal, quiet } = outcome.shared;
  if (backgroundDb === null) return null;
  const above = (db: number): string => (db - backgroundDb < LOST_IN_ROOM_DB ? 'hardly above it' : `${Math.round(db - backgroundDb)} dB above it`);
  return `${level(backgroundDb)} dBFS(A)${normal && quiet ? `; normal printing ${above(normal.leqDb)}, quiet ${above(quiet.leqDb)}` : ''}`;
}

function perMinute(value: number | null): string {
  return value === null ? 'not counted' : value.toFixed(1);
}

/** The text "Copy result" puts on the clipboard, for a forum post. Plain ASCII apart from the code. */
export function copyText(outcome: Outcome): string {
  const { shared, verdict } = outcome;
  const lines: string[] = [];
  if (outcome.simulated) lines.push('SIMULATED RECORDING. NOT A PRINTER. Not a measurement.');
  const byHand = switchedByHand(outcome);
  lines.push(`Hush noise meter result (${byHand ? 'quick test' : shared.kind === 'ab' ? 'A/B test print' : 'two recordings'})`);
  if (verdict.figure) {
    const [lo, hi] = interval(verdict.figure.ci95, true);
    if (outcome.levels) lines.push(...levelLines(outcome.levels));
    lines.push(`${outcome.levels ? 'All quiet blocks together, minus normal' : 'Quiet minus normal'}: ${signed(verdict.figure.quietMinusNormalDb, 1, true)} dB (95% interval ${lo} to ${hi} dB)`);
    lines.push(`How sure: ${includesZero(verdict.figure) ? 'no clear difference, the interval includes zero' : verdict.trust === 'solid' ? 'solid' : 'rough, with reservations'}`);
  } else {
    lines.push('Quiet minus normal: cannot tell from this recording');
    lines.push(`Why: ${verdict.blockers.map((b) => BLOCKER_LABEL[b]).join('; ')}`);
  }
  if (verdict.figure && shared.normal && shared.quiet) {
    if (shared.kind === 'ab') {
      lines.push(`${byHand ? 'Stretches' : 'Blocks'} used: ${shared.normal.blocks} normal, ${shared.quiet.blocks} quiet (${shared.pairs} independent pairs)`);
    }
    lines.push(`Level on this phone: normal ${level(shared.normal.leqDb, true)}, quiet ${level(shared.quiet.leqDb, true)} dBFS(A)`);
    lines.push(`Knocks per minute: normal ${perMinute(shared.normal.thumpsPerMinute)}, quiet ${perMinute(shared.quiet.thumpsPerMinute)}`);
  }
  if (shared.kind === 'ab' && shared.alignment) lines.push(`Timing: ${byHand ? 'switched back and forth during one print' : timedByTap(outcome) ? 'tapped by the owner' : 'found in the sound'}`);
  if (shared.plan) lines.push(`Quiet side: ${shared.plan.quietLevel.split('+').join(', ')}`);
  const missing = verdict.missingSeconds > 0 ? `${formatDuration(verdict.missingSeconds)} missing` : 'nothing missing';
  lines.push(`Recording: ${formatDuration(shared.durationSeconds)}, ${missing}`);
  lines.push(`Microphone processing: ${processingText(outcome)}`);
  const speaker = speakerTestText(outcome);
  if (speaker) lines.push(`Speaker test: ${speaker}`);
  lines.push(`Phone: ${PLATFORM[shared.capture.platform]}`);
  lines.push(`Hush ${HUSH_VERSION}`);
  lines.push(`Result code: ${outcome.code}`);
  return lines.join('\n');
}
