import { describe, expect, it } from 'vitest';
import { answers, readKept, stepTestWords } from './steptest';

const BROWSER = 'Mozilla/5.0 (Phone) A/1';
const kept = (test: unknown, userAgent = BROWSER): string => JSON.stringify({ userAgent, test });

describe('the kept answer of the speaker test', () => {
  const passed = { verdict: 'true', playedDb: 12, heardDb: 11.8 } as const;

  it('counts for the browser that gave it, and for no other', () => {
    expect(readKept(kept(passed), BROWSER)).toEqual(passed);
    expect(readKept(kept(passed), 'Mozilla/5.0 (Phone) A/2')).toBeUndefined();
    for (const broken of [null, '', '{', '[]', '3', kept({ verdict: 'splendid' })]) expect(readKept(broken, BROWSER)).toBeUndefined();
  });

  it('is an answer only when the phone heard itself', () => {
    expect(answers(passed)).toBe(true);
    expect(answers({ verdict: 'squeezed', playedDb: 12, heardDb: 7 })).toBe(true);
    expect(answers({ verdict: 'too-soft', playedDb: 12, heardDb: null })).toBe(false);
    expect(stepTestWords(passed).text).toContain('a step of 12 dB as 11.8 dB');
    // A step of the right size needs another reason to be refused.
    expect(stepTestWords({ verdict: 'squeezed', playedDb: 12, heardDb: 12.6 }).text).toContain('12.6 dB, but loud and soft crept');
    expect(stepTestWords({ verdict: 'squeezed', playedDb: 12, heardDb: 5 }).text).toContain('as 5.0 dB. That is');
  });
});
