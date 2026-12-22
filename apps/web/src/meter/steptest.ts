/**
 * The speaker test: whether this phone, in this browser, hears a step in loudness as large as it is.
 * The answer belongs to the phone, so it is kept on it and goes along with every recording made here.
 * An update of the browser may change how it treats the microphone, and asks for the test again.
 */
import { bendsLevels, readStepTest, type StepTest } from '@u1-hush/acoustics';

const STORAGE_KEY = 'hush-speaker-test';

/** The kept answer, if this very browser gave it. */
export function readKept(text: string | null, userAgent: string): StepTest | undefined {
  try {
    const kept = JSON.parse(text ?? 'null') as { userAgent?: string; test?: unknown } | null;
    return kept?.userAgent === userAgent ? readStepTest(kept.test) : undefined;
  } catch {
    return undefined;
  }
}

export function keptStepTest(): StepTest | undefined {
  try {
    return readKept(localStorage.getItem(STORAGE_KEY), navigator.userAgent);
  } catch {
    return undefined;
  }
}

/** Whether the test said something about the phone. One that did not hear itself says nothing. */
export const answers = (test: StepTest | undefined): test is StepTest => test?.verdict === 'true' || bendsLevels(test);

export function keepStepTest(test: StepTest): void {
  if (!answers(test)) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ userAgent: navigator.userAgent, test }));
  } catch {
    // Without storage the test is asked for again next time.
  }
}

/** "a step of 12 dB as 11.8 dB". */
export const heardAs = (test: StepTest): string => `a step of ${test.playedDb} dB as ${(test.heardDb ?? 0).toFixed(1)} dB`;

export interface TestWords {
  tone: 'good' | 'error' | 'warning';
  title: string;
  text: string;
}

/** A step within this of its true size is given away by what the levels did while it lasted. */
const ABOUT_RIGHT_DB = 1.5;

export function stepTestWords(test: StepTest): TestWords {
  const sized = Math.abs((test.heardDb ?? 0) - test.playedDb) <= ABOUT_RIGHT_DB;
  switch (test.verdict) {
    case 'true':
      return { tone: 'good', title: 'This phone hears differences as they are.', text: `It heard ${heardAs(test)}. No sign of gain control.` };
    case 'squeezed':
      return {
        tone: 'error',
        title: 'This phone changes loud and quiet.',
        text: `It heard ${heardAs(test)}${sized ? ', but loud and soft crept towards each other while it played' : ''}. That is what gain control does, and every difference would read too small. Try another browser or another phone.`,
      };
    case 'cleaned':
      return {
        tone: 'error',
        title: 'This phone takes steady noise away.',
        text: `It heard ${heardAs(test)}${sized ? ', but the noise faded while it played' : ''}. That is what noise suppression does, and it would do the same to a printer. Try another browser or another phone.`,
      };
    case 'too-soft':
      return {
        tone: 'warning',
        title: 'The phone did not hear itself well enough.',
        text: 'Turn the volume up, take off headphones and Bluetooth speakers, and wait for a quiet moment. If it still hears nothing, this browser takes its own sound out of the microphone and cannot do this test.',
      };
    case 'overloaded':
      return { tone: 'warning', title: 'The noise was too loud for the microphone.', text: 'Turn the volume down to about half, then play it again.' };
  }
}
