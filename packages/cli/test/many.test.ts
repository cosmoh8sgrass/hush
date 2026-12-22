import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { cleanWorkDirs, copyFixture, fixture, hush, library, read, same, workDir } from './run.js';

afterAll(cleanWorkDirs);

const START = '2026-12-22T22:30';
const quietOf = (name: string): Uint8Array => library(fixture(name), name, { level: 'night' }).saved;

/** A folder the way a slicer leaves it: two prints, a package, and things that are not prints. */
function exports(): string {
  const dir = workDir();
  copyFixture('box-1t-pla.gcode', dir, 'box 2.gcode');
  copyFixture('box-1t-pla-normalhop.gcode', dir, 'box 10 [draft].gcode');
  copyFixture('box-1t-pla.gcode.3mf', dir, 'box.gcode.3mf');
  writeFileSync(join(dir, 'project.3mf'), 'not a print');
  writeFileSync(join(dir, 'notes.txt'), 'not a print');
  return dir;
}

describe('several files at once', () => {
  // The wildcard is handed over as it is: that is what PowerShell and cmd do.
  it('a wildcard takes G-code and packages, each comes out as it would by itself, and the table lists them', () => {
    const dir = exports();
    const run = hush(['*', '--start', START], dir);
    expect(run).toMatchObject({ code: 0, stderr: '' });
    expect(readdirSync(dir).filter((name) => name.includes('_hush')).sort()).toEqual(['box 10 [draft]_hush.gcode', 'box 2_hush.gcode', 'box_hush.gcode.3mf']);
    expect(same(read(join(dir, 'box 2_hush.gcode')), quietOf('box-1t-pla.gcode'))).toBe(true);
    expect(same(read(join(dir, 'box_hush.gcode.3mf')), quietOf('box-1t-pla.gcode.3mf'))).toBe(true);
    const lines = run.stdout.split('\n');
    expect(lines[0]).toMatch(/^File +As sliced +With Hush +Added +Finish$/);
    // In the order a person counts: 2 before 10.
    expect(lines.slice(1, 4).map((line) => line.split(/ {2,}/)[0])).toEqual(['box 2.gcode', 'box 10 [draft].gcode', 'box.gcode.3mf']);
    expect(lines[1]).toMatch(/ 25 min +32 min +6 min \(\+25 %\) +23:01$/);
    expect(run.stdout).toContain('3 files: 3 written next to the sliced files.');

    // Again: the quiet copies are not taken for prints, or each run would double the folder.
    const again = hush(['.', '--start', START, '--json'], dir);
    const json = JSON.parse(again.stdout) as { files: Array<{ input: string }>; skipped: string[]; refused: number };
    expect(json.files.map(({ input }) => input)).toEqual(['box 2.gcode', 'box 10 [draft].gcode', 'box.gcode.3mf']);
    expect(json.skipped).toHaveLength(3);
    expect(readdirSync(dir)).toHaveLength(8);
  });

  it('one refused file does not stop the others, and the exit code says that one was refused', () => {
    const dir = exports();
    writeFileSync(join(dir, 'a broken one.gcode'), 'hello');
    const run = hush(['a broken one.gcode', 'box 2.gcode', '-o', 'quiet'], dir);
    expect(run.code).toBe(1);
    expect(run.stdout).toMatch(/^a broken one\.gcode +refused$/m);
    expect(run.stdout).toMatch(/^ {2}a broken one\.gcode: This does not look like a sliced print/m);
    expect(run.stdout).toContain('2 files: 1 written to quiet, 1 refused.');
    expect(readdirSync(join(dir, 'quiet'))).toEqual(['box 2_hush.gcode']);
    // --quiet still says what is wrong.
    const silent = hush(['a broken one.gcode', 'box 2.gcode', '--quiet'], dir);
    expect(silent).toMatchObject({ code: 1, stdout: '' });
    expect(silent.stderr).toMatch(/^hush: a broken one\.gcode: .*\n$/);
  });

  it('a list a shell expanded by itself leaves out the copies of files in it', () => {
    const dir = exports();
    expect(hush(['box 2.gcode', '--quiet'], dir).code).toBe(0);
    const run = hush(['box 2.gcode', 'box 2_hush.gcode', '--start', START], dir);
    expect(run.code).toBe(0);
    expect(run.stdout).toContain('Left out, because Hush made it: box 2_hush.gcode.');
    expect(readdirSync(dir)).not.toContain('box 2_hush_hush.gcode');
  });

  it('two files with one name from two folders are not written over each other', () => {
    const dir = exports();
    mkdirSync(join(dir, 'monday'));
    copyFixture('box-1t-pla.gcode', join(dir, 'monday'), 'box 2.gcode');
    const run = hush(['box 2.gcode', '*/box 2.gcode', '-o', 'quiet'], dir);
    expect(run.code).toBe(2);
    expect(run.stderr).toMatch(/would both be written to/);
    expect(readdirSync(dir)).not.toContain('quiet');
  });

  it('a folder changed in place is put back by undo, byte for byte, and files Hush did not touch stay', () => {
    const dir = exports();
    expect(hush(['box 2.gcode', 'box 10 [draft].gcode', '--in-place', '--quiet'], dir)).toEqual({ code: 0, stdout: '', stderr: '' });
    expect(same(read(join(dir, 'box 2.gcode')), quietOf('box-1t-pla.gcode'))).toBe(true);
    const undo = hush(['undo', '.', '--in-place'], dir);
    expect(undo.code).toBe(0);
    expect(undo.stdout).toContain('1 file has no Hush marks and was left alone.');
    expect(same(read(join(dir, 'box 2.gcode')), fixture('box-1t-pla.gcode'))).toBe(true);
    expect(same(read(join(dir, 'box 10 [draft].gcode')), fixture('box-1t-pla-normalhop.gcode'))).toBe(true);
    expect(same(read(join(dir, 'box.gcode.3mf')), fixture('box-1t-pla.gcode.3mf'))).toBe(true);
  });
});
