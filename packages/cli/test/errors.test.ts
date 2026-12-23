import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { cleanWorkDirs, copyFixture, fixture, hush, workDir } from './run.js';

afterAll(cleanWorkDirs);

/** One plain line on stderr that starts with "hush:", nothing on stdout, and no stack trace. */
function expectOneLine(run: { stdout: string; stderr: string }): void {
  expect(run.stdout).toBe('');
  expect(run.stderr.startsWith('hush: ')).toBe(true);
  expect(run.stderr.endsWith('\n')).toBe(true);
  expect(run.stderr.trimEnd().split('\n')).toHaveLength(1);
  expect(run.stderr).not.toMatch(/\n\s+at /);
}

/** The box print with its printer changed, so the file says it is for another machine. */
function otherPrinterFile(dir: string, printer = 'Other Printer'): string {
  const text = Buffer.from(fixture('box-1t-pla.gcode'))
    .toString('latin1')
    .replace('; printer_model = Snapmaker U1', `; printer_model = ${printer}`)
    .replace('; printer_settings_id = Snapmaker U1 (0.4 nozzle)', '; printer_settings_id = Other Printer');
  const path = join(dir, 'other.gcode');
  writeFileSync(path, Buffer.from(text, 'latin1'));
  return path;
}

function half(dir: string): string {
  const print = fixture('box-1t-pla.gcode');
  writeFileSync(join(dir, 'half.gcode'), print.subarray(0, print.length / 2));
  return 'half.gcode';
}

describe('exit codes and messages', () => {
  const USAGE: Array<[string, string[]]> = [
    ['an unknown option', ['print.gcode', '--loud']],
    ['an unknown level', ['print.gcode', '--level', 'loud']],
    ['an impossible quiet window', ['print.gcode', '--quiet-hours', '25:00-07:00']],
    ['a start that is not a time', ['print.gcode', '--start', 'tomorrow']],
    ['--ab with quiet hours', ['print.gcode', '--ab', '--quiet-hours', '22:00-07:00']],
    ['--ab-levels with one level', ['print.gcode', '--ab-levels', '--level', 'silent']],
    ['--in-place with -o', ['print.gcode', '--in-place', '-o', 'x.gcode']],
    ['-o naming the input', ['print.gcode', '-o', 'print.gcode']],
    ['--plate for several files', ['print.gcode', '*.gcode', '--plate', '1']],
    ['an option without its value', ['print.gcode', '--level']],
    ['--plate on plain G-code', ['print.gcode', '--plate', '1']],
    ['send without a printer', ['send', 'print.gcode']],
    ['send to an address that is not one', ['send', 'print.gcode', '--printer', 'ftp://printer']],
    ['undo of several files into one', ['undo', '*.gcode', '-o', 'x.gcode']],
    ['night without a printer', ['night', '22:00-07:00']],
    ['night hours that are not times', ['night', '22-7', '--printer', '192.168.1.50']],
    ['a level without night hours', ['night', 'off', '--level', 'silent', '--printer', '192.168.1.50']],
    ['night hours on a day that is none', ['night', '22:00-07:00 day 23:00-09:00', '--printer', '192.168.1.50']],
    ['quiet hours on a day without any', ['print.gcode', '--quiet-hours', '22:00-07:00 fri']],
    ['speeds to avoid that end before they begin', ['print.gcode', '--avoid', '180-120']],
    ['speeds to avoid in a slicer preset, which has no setting for them', ['slicer', 'preset', 'print.gcode', '--avoid', '120-180']],
    ['ui with a port out of range', ['ui', '--port', '70000']],
  ];

  it.each(USAGE)('%s is a usage error: exit 2, one line', (_label, args) => {
    const dir = workDir();
    copyFixture('box-1t-pla.gcode', dir, 'print.gcode');
    const run = hush(args, dir);
    expect(run.code).toBe(2);
    expectOneLine(run);
    expect(run.stderr).toContain('Run "hush --help" for the options.');
    expect(readdirSync(dir)).toEqual(['print.gcode']);
  });

  it('no arguments prints the help to stderr and exits 2', () => {
    const run = hush([]);
    expect(run.code).toBe(2);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('Usage');
  });

  it('--help prints the help to stdout and exits 0', () => {
    const run = hush(['--help']);
    expect(run.code).toBe(0);
    expect(run.stdout).toContain('hush undo <file>');
    expect(run.stderr).toBe('');
  });

  const REFUSED: Array<[string, (dir: string) => string[], RegExp]> = [
    ['a missing file', () => ['missing.gcode'], /^hush: There is no file at missing\.gcode\. Check the path and try again\.\n$/],
    ['a print that breaks off, whose heaters nobody would switch off', (dir) => [half(dir)], /^hush: half\.gcode: This print is not complete: /],
    ['the same on its way to a printer', (dir) => ['send', half(dir), '--printer', '127.0.0.1:9'], /^hush: half\.gcode: This print is not complete: /],
    [
      'a folder with no print in it',
      (dir) => {
        mkdirSync(join(dir, 'folder'));
        return ['folder'];
      },
      /^hush: There is no \.gcode or \.gcode\.3mf file in folder\.\n$/,
    ],
    ['a wildcard that matches nothing', () => ['nothing*.gcode'], /^hush: No \.gcode or \.gcode\.3mf file matches nothing\*\.gcode\.\n$/],
    [
      'a file for another printer',
      (dir) => [otherPrinterFile(dir)],
      /^hush: other\.gcode: .*not for a Snapmaker U1.* Add --force to process it anyway\.\n$/,
    ],
    ['undo of a file Hush never touched', () => ['undo', 'print.gcode'], /^hush: print\.gcode has no Hush marks, so there is nothing to undo/],
    [
      'send to a port where nothing listens',
      () => ['send', 'print.gcode', '--printer', '127.0.0.1:1'],
      /^hush: No printer answered at http:\/\/127\.0\.0\.1:1\. Check the address/,
    ],
  ];

  it.each(REFUSED)('%s is refused: exit 1, one line', (_label, args, message) => {
    const dir = workDir();
    copyFixture('box-1t-pla.gcode', dir, 'print.gcode');
    const argv = args(dir);
    const before = readdirSync(dir).sort();
    const run = hush(argv, dir);
    expect(run.code).toBe(1);
    expectOneLine(run);
    expect(run.stderr).toMatch(message);
    expect(readdirSync(dir).sort()).toEqual(before);
  });

  it('--force processes a file sliced for another printer and says so', () => {
    const dir = workDir();
    const path = otherPrinterFile(dir);
    const run = hush([path, '--force'], dir);
    expect(run.code).toBe(0);
    expect(run.stdout).toMatch(/Note: .*not for a Snapmaker U1/);
    expect(readdirSync(dir).sort()).toEqual(['other.gcode', 'other_hush.gcode']);
  });

  it('a file cannot command the terminal through a message', () => {
    // Fills the clipboard, clears the screen, and the same in the eight-bit form.
    const run = hush([otherPrinterFile(workDir(), 'X\u001b]52;c;ZXZpbA==\u0007\u001b[2J\u009b2JY')]);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain('X?]52;c;ZXZpbA==?');
    expect(run.stderr).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
  });
});
