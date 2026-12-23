import { describe, expect, it } from 'vitest';
import { analyzeAB, compareLevels, syntheticTrace, type ABResult, type LevelsResult, type PlanTimeline } from '../src/index.js';

const ORDER = ['evening', 'night', 'silent'];
const TURNS = ['silent', 'night', 'evening', 'night', 'evening', 'silent', 'evening', 'silent', 'night', 'silent', 'night', 'evening', 'night', 'evening'];
const LENGTHS = [62, 78, 51, 88, 57, 70, 83, 66, 54, 75];

/** What Hush makes for "all three levels": a normal block, a quiet one, and the levels in turn. */
function planOf(turns: readonly string[]): PlanTimeline {
  let at = 0;
  const segments = turns.flatMap((level, i) =>
    [{ quiet: false, level: 'normal' }, { quiet: true, level }].map((side, k) => {
      const start = at;
      at += LENGTHS[(2 * i + k) % LENGTHS.length]!;
      return { ...side, start, end: at };
    }),
  );
  return { totalSeconds: at, firstLayerSeconds: 0, segments };
}

const plan = planOf(TURNS);

function heard(quietDb: Record<string, number>, { seed = 1, blockSigmaDb = 0.5, driftDbPerHour = 0, of = plan } = {}): LevelsResult | null {
  const trace = syntheticTrace({ plan: of, offsetSeconds: 40, stretch: 1, normalDb: -40, quietDb: -45, quietDbOf: (level) => quietDb[level], noiseDb: 1.5, noiseCorrelationSeconds: 5, blockSigmaDb, driftDbPerHour, seed });
  return compareLevels(analyzeAB({ ...trace, sync: [{ recordingSeconds: 40, planSeconds: 0 }] }, of), ORDER);
}

describe('compareLevels', () => {
  it('tells three levels apart and names the last one that a person would hear', () => {
    const result = heard({ evening: -42, night: -46, silent: -46.2 })!;
    expect(result.levels.map(({ level }) => level)).toEqual(ORDER);
    [-2, -6, -6.2].forEach((truth, i) => expect(Math.abs(result.levels[i]!.db - truth)).toBeLessThan(1));
    expect(result.levels[result.enough!]!.level).toBe('night');
    expect(result.further).toHaveLength(1);
    expect(Math.abs(result.further[0]!.db)).toBeLessThan(1);
  });

  it('goes on to the quietest level when each one is heard to help', () => {
    const result = heard({ evening: -42, night: -45, silent: -49 })!;
    expect(result.levels[result.enough!]!.level).toBe('silent');
    expect(result.further).toEqual([]);
  });

  it('does not go past a level that no later one is shown to beat', () => {
    // Steps of 1.2 and 1 dB, each within the 1.3 dB of doubt: only the first level is clearly beaten, by the last.
    const means: Record<string, number> = { evening: 2, night: 3.2, silent: 4.2 };
    const quietDifferences = ORDER.flatMap((level) => [-1, 0, 1, 0].map((off) => ({ level, differenceDb: means[level]! + off })));
    const result = compareLevels({ blocks: quietDifferences.map(({ level }) => ({ quiet: true, level })), quietDifferences } as unknown as ABResult, ORDER)!;
    expect(result.levels[result.enough!]!.level).toBe('night');
    expect(result.further.map(({ db }) => db)).toEqual([expect.closeTo(-1, 6)]);
  });

  it('names no level when none is quieter than normal printing', () => {
    expect(heard({ evening: -40, night: -40, silent: -40 })!.enough).toBeNull();
  });

  it('is not misled by a room that grows quieter all through the print', () => {
    const steady = heard({ evening: -42, night: -45, silent: -45 }, { blockSigmaDb: 0 })!;
    const drifting = heard({ evening: -42, night: -45, silent: -45 }, { blockSigmaDb: 0, driftDbPerHour: -12 })!;
    drifting.levels.forEach((level, i) => expect(level.db).toBeCloseTo(steady.levels[i]!.db, 0));
  });

  it('gives intervals that hold the true value about as often as they say', () => {
    const truth: Record<string, number> = { evening: -42, night: -45, silent: -46 };
    let held = 0;
    let asked = 0;
    for (let seed = 1; seed <= 120; seed++) {
      const { levels } = heard(truth, { seed, blockSigmaDb: 1 })!;
      for (const { level, ci95 } of levels) {
        asked++;
        if (ci95[0] <= truth[level]! + 40 && ci95[1] >= truth[level]! + 40) held++;
      }
    }
    expect(held / asked).toBeGreaterThan(0.91);
    expect(held / asked).toBeLessThan(0.99);
  });

  it('leaves out a level it heard too little of, and has nothing to say about a print with one level', () => {
    const few = heard({}, { of: planOf(['silent', 'night', 'evening', 'night', 'silent', 'night', 'silent']) })!;
    expect(few.levels.map(({ level }) => level)).toEqual(['night', 'silent']);
    expect(few.missing).toEqual(['evening']);
    expect(heard({}, { of: planOf(['night', 'night', 'night', 'night', 'night']) })).toBeNull();
  });
});
