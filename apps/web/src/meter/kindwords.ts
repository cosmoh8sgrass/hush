/** What the page says about the kinds of sound. Kept apart from the components so the claims can be read, and tested, in one place. */
import { speedsOfTone, type KindSplit, type MomentSound, type SoundKind, type ToneRange } from '@u1-hush/acoustics';

export const KINDS: readonly SoundKind[] = ['steady', 'movement', 'knocks'];

export const KIND_NAME: Record<SoundKind, string> = { steady: 'Steady', movement: 'Movement', knocks: 'Knocks' };

export const KIND_WHAT: Record<SoundKind, string> = {
  steady: 'there all the time: fans, and the room',
  movement: 'comes and goes with the moves: motors, belts and what they shake',
  knocks: 'gone within half a second: Z-hops, tool changes',
};

/** From this share on, one kind is most of the sound. */
const MOST = 0.6;

const LEFT: Record<SoundKind, string> = {
  steady:
    'What is left in quiet mode is mostly steady sound, and slower moves change that little. Hush has a setting for the auxiliary fan and one for the top cover\u2019s fan. It cannot reach the hotend, mainboard and power supply fans, or the room.',
  movement: 'What is left in quiet mode is mostly movement. Speed and acceleration act on it: try a quieter level, or lower limits of your own.',
  knocks: 'What is left in quiet mode is mostly knocks. Z acceleration and the dock speed act on them, so a quieter level does too. Fewer tool changes also help.',
};

/** Which kind to work on next. */
export function whatIsLeft({ shares }: KindSplit): string {
  const [first, second] = [...KINDS].sort((a, b) => shares[b] - shares[a]);
  if (shares[first!] >= MOST) return LEFT[first!];
  return `What is left in quiet mode is a mix, most of it ${KIND_NAME[first!].toLowerCase()} and ${KIND_NAME[second!].toLowerCase()}. No single setting will change it a lot.`;
}

/** "1.3 kHz", "850 Hz": two digits are as good as a pitch that moves with every line of the print. */
export function pitch(hz: number): string {
  return hz >= 995 ? `${(hz / 1000).toFixed(1)} kHz` : `${Math.round(hz / 10) * 10} Hz`;
}

function range({ fromHz, toHz }: ToneRange): string {
  const [from, to] = [pitch(fromHz), pitch(toHz)];
  return from === to ? `about ${from}` : `${from} to ${to}`;
}

const near = (a: number, b: number): boolean => Math.abs(a / b - 1) <= 0.05;

/** Where the tone was, and what makes one there. Null when no tone stood out in normal printing. */
export function toneSentence(normal: ToneRange | null, quiet: ToneRange | null): string | null {
  if (!normal) return null;
  const heard = `The tone that stood out most in normal printing was at ${range(normal)}`;
  if (!quiet) return `${heard}. In quiet mode no tone stood out.`;
  if (near(normal.fromHz, quiet.fromHz) && near(normal.toHz, quiet.toHz)) {
    return `${heard}, and it was the same in quiet mode. A tone that does not move with the speed does not come from the moves, and Hush will change it little.`;
  }
  const speeds = (tone: ToneRange): string => speedsOfTone(tone.fromHz, tone.toHz).map((v) => Math.round(v / 10) * 10).join(' to ');
  return `${heard}, in quiet mode at ${range(quiet)}. The U1's X and Y motors make a full step at that rate when the head moves at ${speeds(normal)} and at ${speeds(quiet)} mm/s, so the tone can be theirs.`;
}

/** What a loud moment of the night sounded like. */
export function momentSoundText(sound: MomentSound | null): string {
  if (!sound || sound.kind === 'knock') return '';
  return sound.kind === 'tone' ? `, a tone at about ${pitch(sound.hz)}` : ', noise without a clear pitch';
}
