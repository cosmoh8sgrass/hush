import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { splitLine } from '../src/self.js';
import { cleanWorkDirs, copyFixture, hush, hushCommand, testEnv, workDir } from './run.js';

/** A corner of the registry of the test's own: the owner's real menu is not touched. */
const CLASSES = `HKCU\\Software\\HushTest-${process.pid}`;
const reg = (...args: string[]): { status: number | null; stdout: string } => spawnSync('reg.exe', args, { encoding: 'utf8' });

const onWindows = process.platform === 'win32';

afterAll(() => {
  if (onWindows) reg('delete', CLASSES, '/f');
  cleanWorkDirs();
});

describe.skipIf(onWindows)('hush explorer elsewhere', () => {
  it('says it is for Windows', () => {
    const run = hush(['explorer', 'install']);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain('is for the Explorer of Windows');
  });
});

describe.skipIf(!onWindows)('hush explorer', () => {
  const env = { HUSH_CLASSES: CLASSES };
  const value = (key: string, name?: string): string | undefined =>
    / REG_SZ +(.*)/.exec(reg('query', `${CLASSES}\\SystemFileAssociations\\${key}\\shell\\Hush${name === 'command' ? '\\command' : ''}`, ...(name === undefined || name === 'command' ? ['/ve'] : ['/v', name])).stdout)?.[1]?.trim();

  it('adds an entry whose command makes the clicked file quiet, and takes it out again', () => {
    const added = hush(['explorer', 'install'], undefined, env);
    expect(added).toMatchObject({ code: 0, stderr: '' });
    expect(value('.gcode')).toBe('Make quiet with Hush');
    expect(value('.gcode', 'AppliesTo')).toBeUndefined();
    // Not for every .3mf: most are projects.
    expect(value('.3mf', 'AppliesTo')).toBe('System.FileName:"*.gcode.3mf"');

    // The very line Windows starts, with a file whose name has a space in it.
    const print = copyFixture('box-1t-pla.gcode', workDir(), 'my box & lid.gcode');
    const line = value('.gcode', 'command') as string;
    expect(line.endsWith(' --wait "%1"')).toBe(true);
    const [program, ...args] = splitLine(line.replace('%1', print), 'win32') as [string, ...string[]];
    const clicked = spawnSync(program, args, { encoding: 'utf8', env: testEnv() });
    expect(clicked.stderr).toBe('');
    expect(existsSync(print.replace('.gcode', '_hush.gcode'))).toBe(true);

    expect(hush(['explorer', 'remove'], undefined, env).stdout).toBe('Took the Hush entry out of Explorer.\n');
    expect(value('.gcode')).toBeUndefined();
    expect(value('.3mf')).toBeUndefined();
    expect(hush(['explorer', 'remove'], undefined, env).stdout).toBe('There is no Hush entry in Explorer.\n');
  });

  it('asks what to do when it is not told', () => {
    expect(hush(['explorer'], undefined, env)).toMatchObject({ code: 2, stdout: '' });
  });
});

/** Start Hush with a console of its own, the way a double click does, but with its window hidden. */
function inOwnWindow(args: readonly string[], done: string): string {
  const { command, args: full } = hushCommand(args);
  const words = full.map((word) => `'"${word}"'`).join(', ');
  // "waits" when it is still there two seconds after its work is done.
  const script = `
    $p = Start-Process -PassThru -WindowStyle Hidden -FilePath '${command}' -ArgumentList ${words}
    $null = $p.Handle
    $until = (Get-Date).AddSeconds(40)
    while (-not (Test-Path '${done}') -and -not $p.HasExited -and (Get-Date) -lt $until) { Start-Sleep -Milliseconds 100 }
    if ($p.WaitForExit(2000)) { "ended with $($p.ExitCode)" } else { 'waits'; $p.Kill() }`;
  return spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', env: testEnv() }).stdout.trim();
}

describe.skipIf(!onWindows)('a window that would close with everything in it', () => {
  it('stays open for a file dropped on the program, and closes when an option was typed', () => {
    const dropped = copyFixture('box-1t-pla.gcode', workDir());
    const quietCopy = dropped.replace('.gcode', '_hush.gcode');
    // A file is dropped on a program. Node cannot tell whose window it is, and a script is not dropped on.
    expect(inOwnWindow([dropped], quietCopy)).toBe(hushCommand([]).command === process.execPath ? 'ended with 0' : 'waits');
    expect(existsSync(quietCopy)).toBe(true);

    const started = copyFixture('box-1t-pla.gcode', workDir());
    expect(inOwnWindow([started, '--level', 'night'], started.replace('.gcode', '_hush.gcode'))).toBe('ended with 0');
    const asked = copyFixture('box-1t-pla.gcode', workDir());
    expect(inOwnWindow([asked, '--level', 'night', '--wait'], asked.replace('.gcode', '_hush.gcode'))).toBe('waits');
  });

  it('does not wait where nobody can press a key', () => {
    const run = hush([join(workDir(), 'missing.gcode'), '--wait']);
    expect(run.code).toBe(1);
    expect(run.stdout).toBe('');
  });
});
