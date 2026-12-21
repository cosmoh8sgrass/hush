import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { cleanWorkDirs, copyFixture, fixture, hush, read, same, workDir } from './run.js';
import { zipMembers } from './zip.js';

afterAll(cleanWorkDirs);

const GCODE = ['box-1t-pla.gcode', 'box-1t-pla-normalhop.gcode', 'duo-2t-pla-petg.gcode', 'quad-4t-pla.gcode'];
const PACKAGES = ['box-1t-pla.gcode.3mf', 'quad-4t-pla.gcode.3mf'];

/** Quiet a copy of the fixture as `print.<ext>` at every setting that changes the file most. */
function quieted(name: string, dir: string, ext: string): string {
  copyFixture(name, dir, `print${ext}`);
  const run = hush([`print${ext}`, '--level', 'silent', '--no-protect-surface', '--quiet'], dir);
  expect(run.code).toBe(0);
  return `print_hush${ext}`;
}

describe('hush undo', () => {
  it.each(GCODE)('%s: gives back the sliced file byte for byte', (name) => {
    const dir = workDir();
    const hushed = quieted(name, dir, '.gcode');
    expect(same(read(join(dir, hushed)), fixture(name))).toBe(false);
    const run = hush(['undo', hushed, '-o', 'back.gcode'], dir);
    expect(run.code).toBe(0);
    expect(run.stdout).toContain('It is byte for byte the file the slicer wrote.');
    expect(same(read(join(dir, 'back.gcode')), fixture(name))).toBe(true);
  });

  it.each(PACKAGES)('%s: every member of the package is the sliced one again', (name) => {
    const dir = workDir();
    const hushed = quieted(name, dir, '.gcode.3mf');
    const run = hush(['undo', hushed, '-o', 'back.gcode.3mf'], dir);
    expect(run.code).toBe(0);
    const original = zipMembers(fixture(name));
    const restored = zipMembers(read(join(dir, 'back.gcode.3mf')));
    expect([...restored.keys()]).toEqual([...original.keys()]);
    for (const [member, bytes] of original) expect(same(restored.get(member) as Uint8Array, bytes), member).toBe(true);
    // The quiet package really was different, in the G-code, its checksum and the time on the printer's screen.
    const quiet = zipMembers(read(join(dir, hushed)));
    for (const member of ['Metadata/plate_1.gcode', 'Metadata/plate_1.gcode.md5', 'Metadata/slice_info.config']) {
      expect(same(quiet.get(member) as Uint8Array, original.get(member) as Uint8Array), member).toBe(false);
    }
  });

  it('without -o drops the _hush suffix, and never writes over a different file there', () => {
    const dir = workDir();
    const hushed = quieted('box-1t-pla.gcode', dir, '.gcode');
    // print.gcode is still the sliced file: undo finds it identical and writes nothing.
    const same1 = hush(['undo', hushed], dir);
    expect(same1.code).toBe(0);
    expect(same1.stdout).toContain('print.gcode is already the sliced file, identical to what undo gives. Nothing was written.');

    writeFileSync(join(dir, 'print.gcode'), 'something else\n');
    const refused = hush(['undo', hushed], dir);
    expect(refused.code).toBe(1);
    expect(refused.stderr).toBe(`hush: print.gcode already exists and is a different file. Choose another name with -o.\n`);
    expect(read(join(dir, 'print.gcode'))).toEqual(new Uint8Array(Buffer.from('something else\n')));
    expect(readdirSync(dir).sort()).toEqual(['print.gcode', 'print_hush.gcode']);
  });

  it('--in-place turns the Hush file back into the sliced file', () => {
    const dir = workDir();
    const hushed = quieted('quad-4t-pla.gcode', dir, '.gcode');
    const run = hush(['undo', hushed, '--in-place', '--json'], dir);
    expect(run.code).toBe(0);
    expect(JSON.parse(run.stdout)).toMatchObject({ command: 'undo', output: hushed, written: true, plates: [hushed] });
    expect(same(read(join(dir, hushed)), fixture('quad-4t-pla.gcode'))).toBe(true);
  });
});
