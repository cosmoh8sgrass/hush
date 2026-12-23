import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { cleanWorkDirs, copyFixture, hush, workDir } from './run.js';

afterAll(cleanWorkDirs);

describe('hush check', () => {
  const dir = workDir();
  copyFixture('box-1t-pla.gcode', dir);
  copyFixture('quad-4t-pla.gcode.3mf', dir);
  hush(['box-1t-pla.gcode', '--quiet'], dir);

  it('says that a quiet file is still the print, against the sliced one or the one it gives back', () => {
    const both = hush(['check', 'box-1t-pla_hush.gcode', 'box-1t-pla.gcode'], dir);
    expect(both.code).toBe(0);
    expect(both.stdout).toMatch(/^box-1t-pla_hush\.gcode, held line by line against box-1t-pla\.gcode: still the same print\.$/m);
    expect(both.stdout).toMatch(/^ {2}ok {2}The same path: all 26,801 moves go to the same places in the same order\.$/m);
    const one = hush(['check', 'box-1t-pla_hush.gcode'], dir);
    expect(one.code).toBe(0);
    expect(one.stdout).toMatch(/The sliced G-code has the SHA-256 [0-9a-f]{64}$/m);
  });

  it('checks each plate of a 3MF', () => {
    hush(['quad-4t-pla.gcode.3mf', '--quiet'], dir);
    const run = hush(['check', 'quad-4t-pla_hush.gcode.3mf', 'quad-4t-pla.gcode.3mf', '--json'], dir);
    expect(run.code).toBe(0);
    expect(JSON.parse(run.stdout)).toMatchObject({ ok: true, plates: [{ plate: 'plate_1.gcode', proof: { ok: true, givesBack: true } }] });
  });

  it('names the line someone changed, and fails', () => {
    const lines = readFileSync(join(dir, 'box-1t-pla_hush.gcode'), 'latin1').split('\n');
    const at = lines.findIndex((line, i) => i > 9000 && /^G1 X\S+ Y\S+ E/.test(line));
    lines[at] = (lines[at] as string).replace(/^G1 X/, 'G1 X1');
    writeFileSync(join(dir, 'edited.gcode'), lines.join('\n'), 'latin1');
    const run = hush(['check', 'edited.gcode', 'box-1t-pla.gcode'], dir);
    expect(run.code).toBe(1);
    expect(run.stdout).toMatch(/: do not print it\.$/m);
    expect(run.stdout).toMatch(/^ {2}NOT OK {2}line \d+: /m);
  });

  it('refuses a file Hush did not make', () => {
    const run = hush(['check', 'box-1t-pla.gcode'], dir);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain('was not made by Hush');
  });
});
