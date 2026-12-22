import { appendFileSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openPrintFile, isHushed } from '@u1-hush/core';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { cleanWorkDirs, copyFixture, fixture, hush, hushProcess, library, read, same, workDir } from './run.js';

interface Watcher {
  out: () => string;
  err: () => string;
  /** Resolves when the output (both streams) matches; the test's own time limit ends it otherwise. */
  says: (text: RegExp) => Promise<void>;
  stop: () => Promise<number | null>;
}

const running: Watcher[] = [];
afterEach(async () => {
  for (const one of running.splice(0)) await one.stop();
});
afterAll(cleanWorkDirs);

function watch(args: string[], cwd: string): Watcher {
  const child = hushProcess(['watch', ...args], cwd);
  let out = '';
  let err = '';
  const waiting = new Set<() => void>();
  const heard = (): void => waiting.forEach((check) => check());
  child.stdout?.on('data', (part: Buffer) => ((out += part.toString()), heard()));
  child.stderr?.on('data', (part: Buffer) => ((err += part.toString()), heard()));
  const ended = new Promise<number | null>((resolve) => child.once('exit', resolve));
  const watcher: Watcher = {
    out: () => out,
    err: () => err,
    says: (text) =>
      new Promise((resolve) => {
        const check = (): void => {
          if (!text.test(out + err)) return;
          waiting.delete(check);
          resolve();
        };
        waiting.add(check);
        check();
      }),
    stop: () => (child.kill('SIGINT'), ended),
  };
  running.push(watcher);
  return watcher;
}

const levels = (path: string): boolean[] => openPrintFile(read(path), path).plates.map((plate) => isHushed(plate.gcode));

describe('hush watch', () => {
  it('quiets what lands, leaves what was there, survives a file it cannot use, takes a new export, and never its own copies', async () => {
    const dir = workDir();
    copyFixture('duo-2t-pla-petg.gcode', dir);
    const watcher = watch(['.', '--level', 'silent'], dir);
    await watcher.says(/1 already there is left alone\./);

    writeFileSync(join(dir, 'broken.gcode'), 'not a print');
    await watcher.says(/broken\.gcode: This does not look like a sliced print/);
    copyFixture('box-1t-pla.gcode', dir, 'part.gcode');
    await watcher.says(/part\.gcode: .*Wrote part_hush\.gcode\./);
    expect(same(read(join(dir, 'part_hush.gcode')), library(fixture('box-1t-pla.gcode'), 'part.gcode', { level: 'silent' }).saved)).toBe(true);

    // The same name with another print in it, as after a change in the slicer.
    copyFixture('quad-4t-pla.gcode', dir, 'part.gcode');
    await watcher.says(/(part\.gcode: .*Wrote[^]*){2}/);
    expect(same(read(join(dir, 'part_hush.gcode')), library(fixture('quad-4t-pla.gcode'), 'part.gcode', { level: 'silent' }).saved)).toBe(true);
    expect(readdirSync(dir).sort()).toEqual(['broken.gcode', 'duo-2t-pla-petg.gcode', 'part.gcode', 'part_hush.gcode']);
  }, 60_000);

  it('waits until a slow copy is complete, and the quiet copy is of the whole print', async () => {
    const dir = workDir();
    const watcher = watch(['.'], dir);
    await watcher.says(/Press Ctrl\+C to stop/);
    const print = fixture('box-1t-pla.gcode');
    const steps = 6;
    for (let i = 0; i < steps; i++) {
      appendFileSync(join(dir, 'slow.gcode'), print.subarray(Math.floor((print.length * i) / steps), Math.floor((print.length * (i + 1)) / steps)));
      expect(existsSync(join(dir, 'slow_hush.gcode'))).toBe(false);
      await new Promise((resolve) => setTimeout(resolve, 900));
    }
    await watcher.says(/Wrote slow_hush\.gcode/);
    expect(watcher.err()).toBe('');
    expect(same(read(join(dir, 'slow_hush.gcode')), library(print, 'slow.gcode', { level: 'night' }).saved)).toBe(true);
  }, 60_000);

  it('--in-place changes each file one time, and --all takes the ones that were there', async () => {
    const dir = workDir();
    const plain = copyFixture('box-1t-pla.gcode', dir);
    const packed = copyFixture('box-1t-pla.gcode.3mf', dir);
    const watcher = watch(['.', '--in-place', '--all'], dir);
    await watcher.says(/box-1t-pla\.gcode\.3mf: .*Changed in place\./);
    await watcher.says(/box-1t-pla\.gcode: .*Changed in place\./);
    // Long enough for its own change to be seen as a new file, if it were taken for one.
    await new Promise((resolve) => setTimeout(resolve, 4500));
    expect(watcher.out().match(/Changed in place/g)).toHaveLength(2);
    expect(watcher.out()).not.toContain('already quiet');
    expect([...levels(plain), ...levels(packed)]).toEqual([true, true]);
    expect(readdirSync(dir)).toHaveLength(2);
  }, 60_000);

  it.each([
    [['watch'], 2, 'hush watch takes one folder'],
    [['watch', 'nowhere'], 1, 'nowhere is not a folder'],
    [['watch', '.', '--level', 'loud'], 2, 'loud'],
    [['watch', '.', '--in-place', '-o', 'x'], 2, 'Use either --in-place or -o'],
  ])('%j ends at once with %i', (args, code, message) => {
    const run = hush(args, workDir());
    expect(run.code).toBe(code);
    expect(run.stderr).toContain(message);
  });
});
