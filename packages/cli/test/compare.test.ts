import { LEVELS } from '@u1-hush/core';
import { simulate } from '@u1-hush/sim';
import { afterAll, describe, expect, it } from 'vitest';
import { HARD_ACCEL, HARD_STEP, profileOf, secondsAbove } from '../src/profile.js';
import { cleanWorkDirs, copyFixture, fixture, hush, workDir } from './run.js';

afterAll(cleanWorkDirs);

describe('profileOf', () => {
  it('counts the time above a speed the way stepping through the ramps does', () => {
    const move = { startV: 20, cruiseV: 300, endV: 60, accelT: 0.28, cruiseT: 0.4, decelT: 0.24 };
    for (const speed of [10, 20, 45, 60, 150, 299, 300, 400]) {
      let stepped = 0;
      const dt = 1e-5;
      for (let t = dt / 2; t < 0.92; t += dt) {
        const v = t < 0.28 ? 20 + (280 * t) / 0.28 : t < 0.68 ? 300 : 300 - (240 * (t - 0.68)) / 0.24;
        if (v > speed) stepped += dt;
      }
      expect(secondsAbove(move, speed)).toBeCloseTo(stepped, 3);
    }
  });

  it('agrees with the simulator on what both of them count', () => {
    const gcode = fixture('quad-4t-pla.gcode');
    const profile = profileOf(gcode, [0.001, 100]);
    const sim = simulate(gcode);
    expect(profile.time).toBe(sim.total.time);
    expect(Math.max(profile.topPrint, profile.topTravel, profile.topFirmware)).toBeCloseTo(sim.total.peakVelocity, 6);
    expect(Math.max(profile.topAccel, profile.topFirmwareAccel)).toBeCloseTo(sim.total.peakAccel, 6);
    expect(profile.hardStarts).toBeGreaterThan(0);
    expect(profile.hardStarts).toBeLessThan(sim.total.accelPhases);
    // In motion at all: never longer than the time that is not spent waiting.
    expect(profile.above[0]?.seconds).toBeLessThan(sim.total.time - sim.total.waitTime);
    expect(profile.above[1]?.seconds).toBeLessThan(profile.above[0]?.seconds as number);
  });
});

interface Compared {
  files: Array<{ label: string; hushed: boolean; time: number; topPrint: number; topTravel: number; topAccel: number; topZAccel: number; hardStarts: number; layers: number; above: Array<{ speed: number; seconds: number }> }>;
}

describe('hush compare', () => {
  it('a file with its quiet twin, named by either of them, and the limits of the level show', () => {
    const dir = workDir();
    copyFixture('box-1t-pla.gcode', dir);
    expect(hush(['box-1t-pla.gcode', '--level', 'silent'], dir).code).toBe(0);
    const byOriginal = hush(['compare', 'box-1t-pla.gcode', '--speeds', '180,300', '--json'], dir);
    expect(byOriginal.stderr).toBe('');
    const [sliced, quiet] = (JSON.parse(byOriginal.stdout) as Compared).files;
    expect(sliced).toMatchObject({ label: 'box-1t-pla.gcode', hushed: false, topTravel: 500 });
    expect(quiet).toMatchObject({ label: 'box-1t-pla_hush.gcode', hushed: true, layers: sliced?.layers });
    expect(quiet?.topTravel).toBeLessThanOrEqual(LEVELS.silent.travelSpeed as number);
    expect(quiet?.topPrint).toBeLessThanOrEqual(LEVELS.silent.printSpeed as number);
    expect(quiet?.topAccel).toBeLessThanOrEqual(LEVELS.silent.accel as number);
    expect(quiet?.above).toEqual([{ speed: 180, seconds: expect.any(Number) as number }, { speed: 300, seconds: 0 }]);
    expect(quiet?.hardStarts).toBeLessThan((sliced?.hardStarts as number) / 10);

    const byTwin = (JSON.parse(hush(['compare', 'box-1t-pla_hush.gcode', '--speeds', '180,300', '--json'], dir).stdout) as Compared).files;
    expect(byTwin.map(({ label, ...rest }) => rest)).toEqual([sliced, quiet].map((one) => ({ ...one, label: undefined })).map(({ label, ...rest }) => rest));
    expect(byTwin.map((one) => one.label)).toEqual(['As sliced', 'With Hush']);
  });

  it('two different prints: a table, with a word about what differs', () => {
    const dir = workDir();
    copyFixture('box-1t-pla.gcode', dir);
    copyFixture('quad-4t-pla.gcode.3mf', dir);
    const run = hush(['compare', 'box-1t-pla.gcode', 'quad-4t-pla.gcode.3mf'], dir);
    expect(run.code).toBe(0);
    expect(run.stdout).toMatch(/^ +box-1t-pla\.gcode +quad-4t-pla\.gcode\.3mf +Difference\nTime +25 min +1 h 16 min +\+\d+ min \(\+\d+ %\)\n/);
    expect(run.stdout).toMatch(/\nTool changes +0 +120 +\+120\n/);
    expect(run.stdout).toContain('different number of layers');
    expect(run.stdout).toContain(`by ${HARD_STEP} mm/s or more at above ${HARD_ACCEL.toLocaleString('en-US')} mm/s²`);
    expect(run.stdout).toContain('not a measurement of noise');
  });

  it.each([
    [['compare'], 'takes two files'],
    [['compare', 'box.gcode'], 'there is no box_hush.gcode next to it'],
    [['compare', 'box.gcode', 'box.gcode', '--speeds', 'fast'], 'is not a list of speeds'],
    [['compare', 'box.gcode', 'box.gcode', '--plate', '1'], '--plate is for'],
  ])('%j is a wrong command line', (args, message) => {
    const dir = workDir();
    copyFixture('box-1t-pla.gcode', dir, 'box.gcode');
    const run = hush(args, dir);
    expect(run.code).toBe(2);
    expect(run.stderr).toContain(message);
  });
});
