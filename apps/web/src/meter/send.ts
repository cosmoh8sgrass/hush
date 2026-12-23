/**
 * The text an owner can post, and where. The page only makes it and copies it: the form is opened
 * empty, because its address with the result in it would already have sent the result.
 */
import type { NightSummary, Recording } from '@u1-hush/acoustics';
import { HUSH_VERSION } from '@u1-hush/acoustics';
import { REPO_URL } from '../components/Chrome';
import { formatDuration } from '../lib/format';
import { levelName, QUIET_LEVELS } from '../lib/levels';
import { statedConditions, unstatedConditions, type Conditions } from './conditions';
import { momentSoundText } from './kindwords';
import { clockAt, momentLength, nightHeadline, nightSentence, placeText } from './nightwords';
import type { Outcome } from './outcome';
import { speedText, type SpeedOutcome } from './speedwords';
import { copyText } from './words';

export const RESULT_FORM_URL = `${REPO_URL}/issues/new?template=noise-result.yml`;
/** The table that .github/workflows/results.yml keeps. */
export const ALL_RESULTS_URL = `${REPO_URL}/issues?q=label%3A%22all+results%22`;

/** What to choose under "Level" in the form. Null when the meter does not know it. */
export function formLevel(outcome: Outcome): string | null {
  const level = outcome.shared.plan?.quietLevel;
  if (!level) return null;
  if (level === QUIET_LEVELS.join('+')) return 'All three in one print';
  return (QUIET_LEVELS as readonly string[]).includes(level) ? levelName(level) : 'A custom level';
}

function conditionLines(conditions: Conditions): string[] {
  const open = unstatedConditions(conditions);
  return [...statedConditions(conditions).map((row) => `${row.label}: ${row.value}`), ...(open.length > 0 ? [`Not said: ${open.join(', ')}`] : [])];
}

/** The result with what its owner said about it. The code stays last, where the instructions say it is. */
export function resultText(outcome: Outcome, conditions: Conditions): string {
  const lines = copyText(outcome).split('\n');
  return [...lines.slice(0, -1), ...conditionLines(conditions), lines[lines.length - 1]!].join('\n');
}

export function speedResultText(outcome: SpeedOutcome, conditions: Conditions): string {
  return [speedText(outcome), ...conditionLines(conditions), `Hush ${HUSH_VERSION}`].join('\n');
}

export function nightText(summary: NightSummary, recording: Recording, conditions: Conditions): string {
  return [
    'Hush noise meter, night log',
    nightHeadline(summary, recording),
    nightSentence(summary),
    ...summary.moments.map((m) => `${clockAt(recording, m.at)}: ${momentLength(m)}${momentSoundText(m.sound)}, ${Math.round(m.aboveQuietDb)} dB above the quiet${m.place ? `, ${placeText(m.place)}` : ''}`),
    `Listened: ${formatDuration(summary.listenedSeconds)}, ${summary.missingSeconds > 1 ? `${formatDuration(summary.missingSeconds)} missing` : 'nothing missing'}`,
    ...conditionLines(conditions),
    'Levels are dB above the quietest part of this night, from an uncalibrated phone.',
    `Hush ${HUSH_VERSION}`,
  ].join('\n');
}
