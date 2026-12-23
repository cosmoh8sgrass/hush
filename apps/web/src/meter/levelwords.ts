/** What the page says about a test print that tried several levels. Kept apart from the components so the claims can be read, and tested, in one place. */
import { AUDIBLE_DIFFERENCE_DB, type LevelChange, type LevelResult, type LevelsResult } from '@u1-hush/acoustics';
import { levelName } from '../lib/levels';
import { interval, signed } from './words';

/** "−5.1 dB (−6.3 to −3.9)" */
export function changeText({ db, ci95 }: LevelChange, ascii = false): string {
  const [low, high] = interval(ci95, ascii);
  return `${signed(db, 1, ascii)} dB (${low} to ${high})`;
}

const picked = ({ levels, enough }: LevelsResult): LevelResult | null => (enough === null ? null : levels[enough]!);

export function levelsHeadline(result: LevelsResult): string {
  const pick = picked(result);
  if (!pick) return 'No level was clearly quieter';
  const { levels } = result;
  return pick === levels[levels.length - 1] ? `${levelName(pick.level)} is worth it` : `${levelName(pick.level)} is enough`;
}

/** At most this much quieter still, where the interval says that much and no more. */
function mostStill({ ci95 }: LevelChange): number {
  return Math.max(0, 0 - ci95[0]);
}

export function levelsSentences(result: LevelsResult): string[] {
  const { levels, further, enough, missing } = result;
  const pick = picked(result);
  const lines: string[] = [];
  if (!pick) {
    lines.push('On this recording the quiet blocks sounded much like the normal ones, at every level. If a level makes a difference here, it is one you would hardly hear.');
  } else {
    const rest = levels.slice(enough! + 1);
    if (rest.length === 0) {
      lines.push(`The gentler levels were clearly louder than it, or not clearly quieter than normal printing. ${levelName(pick.level)} also takes the longest: use it where the printer still wakes somebody.`);
    }
    rest.forEach((level, i) => {
      const change = further[i]!;
      const name = levelName(level.level);
      if (mostStill(change) < AUDIBLE_DIFFERENCE_DB) lines.push(`${name} takes longer and is at most ${Math.max(0.1, mostStill(change)).toFixed(1)} dB quieter still, which nobody hears.`);
      else lines.push(`${name} takes longer, and this print does not show that you would hear it: ${changeText(change)} against ${levelName(pick.level)}. Another print narrows that down.`);
    });
  }
  if (missing.length > 0) lines.push(`Too few blocks were heard of ${missing.map(levelName).join(' and ')} to say anything about ${missing.length > 1 ? 'them' : 'it'}.`);
  return lines;
}

/** For the copied text. Plain ASCII. */
export function levelLines(result: LevelsResult): string[] {
  return [
    ...result.levels.map((level) => `${levelName(level.level)} minus normal: ${changeText(level, true)} from ${level.blocks} blocks`),
    `In short: ${levelsHeadline(result)}`,
  ];
}
