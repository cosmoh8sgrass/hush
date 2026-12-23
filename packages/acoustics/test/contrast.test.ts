import { describe, expect, it } from 'vitest';
import { analyzeAB, contrastFigures, contrastLevels, gaussianFrom, judge, makeTestPlan, meanInterval, seededRandom, syntheticRecording, type Figure } from '../src/index.js';

/** A figure as a print of `n` block pairs would give it. */
function measured(gauss: () => number, trueDb: number, n: number, spreadDb: number): Figure {
  const m = meanInterval(Array.from({ length: n }, () => trueDb + spreadDb * gauss()));
  return { quietMinusNormalDb: m.mean, ci95: m.ci95 };
}

describe('two measurements held against each other', () => {
  it('calls two prints of the same setting different in about one case of twenty, whatever their size and spread', () => {
    const gauss = gaussianFrom(seededRandom(11));
    const RUNS = 4000;
    for (const [n1, s1, n2, s2] of [[4, 1, 4, 1], [4, 2, 12, 0.5], [20, 1, 6, 1]] as const) {
      let wrong = 0;
      let missed = 0;
      for (let i = 0; i < RUNS; i++) {
        if (contrastFigures(measured(gauss, -4, n1, s1), measured(gauss, -4, n2, s2)).apart) wrong++;
        const { ci95 } = contrastFigures(measured(gauss, -4, n1, s1), measured(gauss, -7, n2, s2));
        if (ci95[0] > -3 || ci95[1] < -3) missed++;
      }
      expect(wrong / RUNS).toBeLessThan(0.06);
      expect(missed / RUNS).toBeLessThan(0.06);
      expect(missed / RUNS).toBeGreaterThan(0.01);
    }
  });

  it('tells two figures apart although their intervals overlap a little', () => {
    const night: Figure = { quietMinusNormalDb: -4, ci95: [-5, -3] };
    const silent: Figure = { quietMinusNormalDb: -5.8, ci95: [-6.8, -4.8] };
    expect(contrastFigures(night, silent)).toMatchObject({ apart: true });
    expect(contrastFigures(night, silent).db).toBeCloseTo(-1.8, 9);
    expect(contrastFigures(silent, night).db).toBeCloseTo(1.8, 9);
    expect(contrastFigures(night, { quietMinusNormalDb: -5, ci95: [-6, -4] }).apart).toBe(false);
  });

  it('keeps an uneven interval on its own side', () => {
    const { ci95 } = contrastFigures({ quietMinusNormalDb: 0, ci95: [-1, 3] }, { quietMinusNormalDb: 0, ci95: [-4, 2] });
    expect(ci95[0]).toBeCloseTo(-5, 9);
    expect(ci95[1]).toBeCloseTo(Math.hypot(2, 1), 9);
  });

  it('finds the level that a cover takes away from both kinds of blocks, which the two figures cannot show', () => {
    const plan = makeTestPlan({ blocks: 12, seed: 5 });
    const heard = (levelDb: number, seed: number) => {
      const recording = { ...syntheticRecording({ plan, offsetSeconds: 20, stretch: 1, normalDb: levelDb, quietDb: levelDb - 5, noiseDb: 0.8, blockSigmaDb: 0.4, seed }), sync: [{ planSeconds: 0, recordingSeconds: 20 }] };
      const result = analyzeAB(recording, plan);
      return { result, figure: judge(result, [recording]).figure! };
    };
    const open = heard(-30, 1);
    const covered = heard(-33, 2);
    for (const quiet of [false, true]) {
      const level = contrastLevels(open.result, covered.result, quiet)!;
      expect(level.db).toBeCloseTo(-3, 0);
      expect(level.apart).toBe(true);
    }
    expect(Math.abs(contrastFigures(open.figure, covered.figure).db)).toBeLessThan(0.5);
  });
});
