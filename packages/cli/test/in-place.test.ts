import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { cleanWorkDirs, copyFixture, fixture, hush, library, read, same, workDir } from './run.js';

afterAll(cleanWorkDirs);

/**
 * The contract of an Orca-family post-processing script (tools/slice/README.md): the slicer
 * runs the configured line with the G-code path added as the last argument, expects the file
 * changed in place, and fails the export on any exit code but 0, showing stderr.
 * Snapmaker Orca hands the script a copy named `<temp>.gcode.pp`.
 */
describe('hush --in-place, as a slicer post-processing script', () => {
  it.each(['box-1t-pla.gcode', 'duo-2t-pla-petg.gcode', 'quad-4t-pla.gcode'])(
    '%s: the file the slicer passes last is changed in place and nothing else is written',
    (name) => {
      const dir = workDir();
      const path = copyFixture(name, dir, '.123456.gcode.pp');
      const run = hush(['--in-place', '--level', 'night', path], dir);
      expect(run.code).toBe(0);
      expect(run.stderr).toBe('');
      expect(readdirSync(dir)).toEqual(['.123456.gcode.pp']);
      expect(same(read(path), library(fixture(name), name, { level: 'night' }).saved)).toBe(true);
    },
  );

  it('a file it refuses stays exactly as it was, and the reason is on stderr', () => {
    const dir = workDir();
    const path = join(dir, 'export.gcode.pp');
    const text = Buffer.from(fixture('box-1t-pla.gcode')).toString('latin1').replace('; printer_model = Snapmaker U1', '; printer_model = Other Printer');
    const bytes = Buffer.from(text.replace('; printer_settings_id = Snapmaker U1 (0.4 nozzle)', '; printer_settings_id = Other'), 'latin1');
    writeFileSync(path, bytes);
    const run = hush(['--in-place', path], dir);
    expect(run.code).toBe(1);
    expect(run.stderr).toMatch(/^hush: export\.gcode\.pp: .* Add --force to process it anyway\.\n$/);
    expect(same(read(path), new Uint8Array(bytes))).toBe(true);
  });

  it('with quiet hours that the print does not reach, the file is left as it is', () => {
    const dir = workDir();
    const path = copyFixture('box-1t-pla.gcode', dir, 'export.gcode.pp');
    const run = hush(['--in-place', '--quiet-hours', '03:00-04:00', '--start', '2026-12-22T10:00:00+05:30', path], dir);
    expect(run.code).toBe(0);
    expect(run.stdout).toContain('so the file was left as it is');
    expect(same(read(path), fixture('box-1t-pla.gcode'))).toBe(true);
  });

  it('a .gcode.3mf is changed in place too', () => {
    const dir = workDir();
    const path = copyFixture('quad-4t-pla.gcode.3mf', dir, 'print.gcode.3mf');
    const run = hush(['--in-place', '--quiet', path], dir);
    expect(run).toEqual({ code: 0, stdout: '', stderr: '' });
    expect(same(read(path), library(fixture('quad-4t-pla.gcode.3mf'), 'print.gcode.3mf', { level: 'night' }).saved)).toBe(true);
  });
});
