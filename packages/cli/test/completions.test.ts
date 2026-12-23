import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { SHELLS } from '../src/completions.js';
import type { Shell } from '../src/completions.js';
import { HELP } from '../src/help.js';
import { TOPICS } from '../src/topics.js';
import { cleanWorkDirs, hush, workDir } from './run.js';

afterAll(cleanWorkDirs);

/** Git's bash on Windows: a plain `bash` there may be the one of WSL, which cannot see the test's folder by its name. */
const BASH = process.platform === 'win32' ? join(spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout.trim(), '../../../bin/bash.exe') : 'bash';
const has = (program: string): boolean => spawnSync(program, ['--version']).status === 0;

/** The script as the command prints it, in a folder with a print in it. */
function scriptIn(shell: Shell): { dir: string; script: string } {
  const dir = workDir();
  const { code, stdout } = hush(['completions', shell]);
  expect(code).toBe(0);
  const script = join(dir, `hush-completions.${shell === 'powershell' ? 'ps1' : shell}`);
  writeFileSync(script, stdout);
  mkdirSync(join(dir, 'files'));
  writeFileSync(join(dir, 'files', 'box.gcode'), '');
  return { dir: join(dir, 'files'), script };
}

/** What is typed, with the cursor at its end, and what the Tab key must offer. */
const CASES: readonly [line: string, offered: string[]][] = [
  ['hush co', ['compare', 'config', 'completions']],
  ['hush --le', ['--level']],
  ['hush box.gcode --level ', ['evening', 'night', 'silent']],
  // "night" here is a level and not the command.
  ['hush box.gcode --level night --re', ['--report']],
  ['hush watch prints --a', ['--as', '--accel', '--aux-fan', '--avoid', '--add-at-most', '--all']],
  ['hush info --l', []],
  ['hush slicer ', ['install', 'remove', 'preset']],
  ['hush config li', ['light-off']],
  ['hush config light-off ', ['yes', 'no', 'default']],
  ['hush help wa', ['watch']],
];

/** What the bash script holds: the options after each command, with those of `hush <file>` under "*". */
function table(): Record<string, string[]> {
  const { stdout } = hush(['completions', 'bash']);
  return Object.fromEntries([...stdout.matchAll(/^ {8}([a-z]+|\*)\) offer='(-[^']*)' ;;$/gm)].map(([, command, options]) => [command, (options as string).split(' ')]));
}

describe('what the completions know', () => {
  it('has every command the help names, and every option the help of the main command names', () => {
    const { '*': main, ...commands } = table();
    const inHelp = [...HELP.matchAll(/^ {2}hush ([a-z]+)\b/gm)].map(([, word]) => word as string);
    // Every page of help belongs to a command too, so a new command cannot be left out here without this failing.
    expect(Object.keys(commands).sort()).toEqual([...new Set([...inHelp, ...Object.keys(TOPICS)])].sort());

    const section = HELP.slice(HELP.indexOf('Options for hush <file>'), HELP.indexOf('Forms of hush night'));
    const named = new Set([...section.matchAll(/--[a-z][a-z-]+/g)].map(([option]) => option));
    expect(named.size).toBeGreaterThan(25);
    expect([...named].filter((option) => !main?.includes(option))).toEqual([]);
  });

  it('offers only options of hush night that it takes', () => {
    // The light cannot be switched off and left alone at once.
    const options = (table()['night'] as string[]).filter((option) => !['--help', '--printer', '--no-light-off'].includes(option));
    const value: Record<string, string> = { '--level': 'night', '--output': join(workDir(), 'hush.cfg'), '--travel': '250', '--accel': '3000', '--aux-fan': '40', '--cover-fan': '30' };
    const run = hush(['night', '22:00-07:00', ...options.flatMap((option) => (option in value ? [option, value[option] as string] : [option]))]);
    expect(run).toMatchObject({ code: 0, stderr: '' });
  });

  it('asks which shell, when it is not told or does not know it', () => {
    for (const args of [[], ['tcsh']]) {
      const run = hush(['completions', ...args]);
      expect(run.code).toBe(2);
      expect(run.stderr).toContain('Say which shell: hush completions powershell, bash, zsh or fish.');
    }
  });

  it('writes plain ASCII, which every shell reads the same way whatever its code page', () => {
    for (const shell of SHELLS) expect(hush(['completions', shell]).stdout).toMatch(/^[\x0a\x20-\x7e]+$/);
  });
});

describe('in the shells', () => {
  it('bash', () => {
    const { dir, script } = scriptIn('bash');
    const tries = CASES.map(([line]) => {
      const words = line.split(' ');
      return `COMP_WORDS=(${words.map((word) => `'${word}'`).join(' ')}); COMP_CWORD=${words.length - 1}; COMPREPLY=(); _hush; echo "\${COMPREPLY[*]}"`;
    });
    // Bash hands --level=si over as three words.
    tries.push(`COMP_WORDS=(hush --level = si); COMP_CWORD=3; _hush; echo "\${COMPREPLY[*]}"`, 'complete -p hush');
    const run = spawnSync(BASH, ['--norc', '-c', `source ../hush-completions.bash\n${tries.join('\n')}`], { cwd: dir, encoding: 'utf8' });
    expect(run.stderr).toBe('');
    expect(run.stdout.trimEnd().split('\n')).toEqual([...CASES.map(([, offered]) => offered.join(' ')), 'silent', 'complete -o default -F _hush hush']);
    expect(script).toContain('.bash');
  });

  it.skipIf(process.platform !== 'win32')('Windows PowerShell', () => {
    const { dir, script } = scriptIn('powershell');
    const lines = [...CASES.map(([line]) => line), 'hush --level=si', 'hush bo', './hush.exe co'];
    const command = [
      `Get-Content -Raw '${script}' | Invoke-Expression`,
      ...lines.map((line) => `(([System.Management.Automation.CommandCompletion]::CompleteInput('${line}', ${line.length}, $null)).CompletionMatches | ForEach-Object { $_.CompletionText }) -join ' '`),
    ].join('\n');
    const run = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', command], { cwd: dir, encoding: 'utf8' });
    expect(run.stderr).toBe('');
    // With nothing of its own to offer for an option, it leaves the word to PowerShell, which finds no file by that name.
    expect(run.stdout.trimEnd().split(/\r?\n/)).toEqual([...CASES.map(([, offered]) => offered.join(' ')), '--level=silent', '.\\box.gcode', 'compare config completions']);
  });

  it.skipIf(!has('fish'))('fish', () => {
    const { dir } = scriptIn('fish');
    const tries = [...CASES.map(([line]) => line), 'hush box.gcode --level=si'].map((line) => `string join -- ' ' (complete -C '${line}' | string split -f1 \\t)\necho .`);
    const run = spawnSync('fish', ['--no-config', '-c', `source ../hush-completions.fish\n${tries.join('\n')}`], { cwd: dir, encoding: 'utf8' });
    expect(run.stderr).toBe('');
    const sorted = (words: readonly string[]): string => [...words].sort().join(' ');
    expect(run.stdout.split('.\n').slice(0, -1).map((text) => sorted(text.trim().split(' ')))).toEqual([...CASES.map(([, offered]) => sorted(offered)), '--level=silent']);
  });
});
