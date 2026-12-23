import { join } from 'node:path';
import { unhush, waitOf } from '@u1-hush/core';
import { afterAll, describe, expect, it } from 'vitest';
import { cleanWorkDirs, copyFixture, fixture, hush, read, same, workDir } from './run.js';

afterAll(cleanWorkDirs);

const EVENING = ['--quiet-hours', '22:00-07:00', '--start', '2026-12-22T22:30'];

describe('--wait-until', () => {
  it('makes a print that waits, plans it from the time it begins, and says what to do', () => {
    const dir = workDir();
    copyFixture('duo-2t-pla-petg.gcode', dir);
    // Begun in the night it is quiet; the hours are counted from there and not from the press.
    const night = hush(['duo-2t-pla-petg.gcode', ...EVENING, '--wait-until', '02:00', '--json'], dir);
    expect(night.stderr).toBe('');
    const json = JSON.parse(night.stdout) as { waitSeconds: number; plates: Array<{ report: { startAt: number; quietSeconds: number; after: { time: number } } }> };
    expect(json.waitSeconds).toBe(3.5 * 3600);
    expect(json.plates[0]?.report.startAt).toBe(Date.parse('2026-12-23T02:00'));
    expect(json.plates[0]?.report.quietSeconds).toBeGreaterThan(1800);
    const made = read(join(dir, 'duo-2t-pla-petg_hush.gcode'));
    expect(waitOf(made)).toBe(3.5 * 3600);
    expect(same(unhush(made), fixture('duo-2t-pla-petg.gcode'))).toBe(true);

    // Begun after the night nothing has to be slowed, and the file is written for the wait alone.
    const morning = hush(['duo-2t-pla-petg.gcode', ...EVENING, '--wait-until', '07:15'], dir);
    expect(morning.stdout).toContain('Wrote duo-2t-pla-petg_hush.gcode');
    expect(morning.stdout).toMatch(/Waits +8 h 45 min after you press start, cold and still\. Press it at 22:30 and the print begins at 07:15/);
    expect(morning.stdout).toContain('It begins with nobody there: clear the plate');
    const info = hush(['info', 'duo-2t-pla-petg_hush.gcode'], dir);
    expect(info.stdout).toMatch(/Waits +8 h 45 min after start is pressed/);
  });

  it('tells a package the time with the wait in it, as the printer shows it', () => {
    const dir = workDir();
    copyFixture('quad-4t-pla.gcode.3mf', dir);
    const seconds = (...options: string[]): number => {
      const run = hush(['quad-4t-pla.gcode.3mf', '--start', '22:30', ...options, '--json'], dir);
      expect(run.code).toBe(0);
      const slice = JSON.parse(run.stdout) as { output: string };
      const unzip = hush(['info', slice.output, '--json'], dir);
      return (JSON.parse(unzip.stdout) as { plates: Array<{ waitSeconds: number }> }).plates[0]?.waitSeconds as number;
    };
    expect(seconds()).toBe(0);
    expect(seconds('--wait-until', '23:00')).toBe(1800);
  });

  it('refuses what cannot be waited for, and hush plan offers it for the best start', () => {
    const dir = workDir();
    copyFixture('box-1t-pla.gcode', dir);
    const refused = (args: string[]): string => {
      const run = hush(args, dir);
      expect(run.code).toBe(2);
      return run.stderr;
    };
    expect(refused(['box-1t-pla.gcode', '--start', '2026-12-22T22:30', '--wait-until', '2026-12-22T22:00'])).toContain('--wait-until is not after');
    expect(refused(['box-1t-pla.gcode', '--start', '2026-12-22T22:30', '--wait-until', '2026-12-24T22:00'])).toContain('more than 24 hours');
    expect(refused(['box-1t-pla.gcode', '--ab', '--wait-until', '07:00'])).toContain('--ab makes a test print');
    expect(refused(['plan', 'box-1t-pla.gcode', ...EVENING, '--wait-until', '07:00'])).toContain('takes no --wait-until');
    const plan = hush(['plan', 'box-1t-pla.gcode', ...EVENING], dir);
    const [, until] = /with the same options and --wait-until (\S+)/.exec(plan.stdout) as RegExpExecArray;
    expect(hush(['box-1t-pla.gcode', ...EVENING, '--wait-until', until as string], dir).stdout).toContain('Changed    nothing');
  });
});
