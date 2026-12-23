import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { JOLT_NOTE, LEVELS } from '@u1-hush/core';
import { afterAll, describe, expect, it } from 'vitest';
import { cleanWorkDirs, copyFixture, hush, workDir } from './run.js';

afterAll(cleanWorkDirs);

interface Compared {
  calmer: { calmer: number | null; words: string } | null;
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

    const { calmer } = JSON.parse(byOriginal.stdout) as Compared;
    expect(calmer).toEqual({ calmer: 1, words: expect.stringMatching(/^box-1t-pla_hush\.gcode is the calmer print: /) as string });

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
    expect(run.stdout).toMatch(/\n  sparse infill +1,578 +6,820 +\+5,242/);
    expect(run.stdout).toMatch(/\nbox-1t-pla\.gcode is the calmer print: 57 % fewer jolts, .+ and it is 50 min shorter, with 13 g less filament\.\n/);
    expect(run.stdout).toContain('The two are not equally high');
    expect(run.stdout).toContain(JOLT_NOTE);
    expect(run.stdout).toContain('not a measurement of noise');
  });

  it('two files of one name are told apart by where they are, and two alike get no verdict', () => {
    const dir = workDir();
    mkdirSync(join(dir, 'old'));
    copyFixture('box-1t-pla.gcode', dir, 'box.gcode');
    copyFixture('box-1t-pla.gcode', join(dir, 'old'), 'box.gcode');
    const run = hush(['compare', 'box.gcode', 'old/box.gcode'], dir);
    expect(run.stdout).toMatch(/^ +box\.gcode +old\/box\.gcode +Difference\n/);
    expect(run.stdout).not.toContain('calmer');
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
