import { describe, expect, it } from 'vitest';
import { aboveRoom, gaussianFrom, seededRandom } from '../src/index.js';

const FRAME = 0.125;
const PRINT_AT = 90;

/** A room, a few seconds of purge line, then a print. */
function heard(roomDb: number, printDb: number, seconds = 150): { frameSeconds: number; levels: Float32Array } {
  const g = gaussianFrom(seededRandom(2));
  const levels = Float32Array.from({ length: seconds / FRAME }, (_, i) => {
    const t = i * FRAME;
    return (t >= PRINT_AT ? printDb : t >= PRINT_AT - 12 ? printDb + 3 : t >= 40 && t < 43 ? roomDb + 25 : roomDb) + g();
  });
  return { frameSeconds: FRAME, levels };
}

describe('how far a print stands above the room', () => {
  it('holds the print against the quiet of the room, not against the purge line or a cough', () => {
    expect(aboveRoom(heard(-60, -45), PRINT_AT)!).toBeCloseTo(16, 0);
    expect(aboveRoom(heard(-48, -45), PRINT_AT)!).toBeLessThan(6);
  });

  it('gives no answer from a meter that was started with the print, or before the print was heard', () => {
    const { levels, frameSeconds } = heard(-60, -45);
    expect(aboveRoom({ frameSeconds, levels: levels.subarray(80 / FRAME) }, 10)).toBeNull();
    expect(aboveRoom({ frameSeconds, levels: levels.subarray(0, 92 / FRAME) }, PRINT_AT)).toBeNull();
  });
});
