import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isHushed, readHushHeader } from '@u1-hush/core';
import { afterAll, describe, expect, it } from 'vitest';
import { hushPresets } from '../src/orca.js';
import { commandLine, pathToType, powershellLine, splitLine } from '../src/self.js';
import { cleanWorkDirs, copyFixture, hush, read, testEnv, workDir } from './run.js';

afterAll(cleanWorkDirs);

const parentsOf = (set: string): string[] => [...new Set(hushPresets().filter((preset) => preset.set === set).map(({ parent }) => parent))];
const PARENTS = parentsOf('snapmaker-orca');

/** A slicer's data folder with the given stock presets, and one preset of the owner's own. */
function slicerFolder(stock: readonly string[], own: Record<string, unknown> = {}): { data: string; processes: string } {
  const data = join(workDir(), 'Snapmaker_Orca');
  const processes = join(data, 'user', '1234', 'process');
  mkdirSync(join(data, 'system'), { recursive: true });
  mkdirSync(processes, { recursive: true });
  writeFileSync(join(data, 'system', 'Snapmaker.json'), JSON.stringify({ process_list: stock.map((name) => ({ name, sub_path: 'x' })) }));
  // As the slicer writes it for an owner who is signed in: the account's folder, and a checksum line at the end.
  writeFileSync(join(data, 'Snapmaker_Orca.conf'), '{"app":{"preset_folder":"1234"}}\n\n# MD5 checksum 00000000000000000000000000000000\n');
  writeFileSync(join(processes, 'Mine.json'), JSON.stringify({ name: 'Mine', ...own }));
  return { data, processes };
}

describe('hush slicer', () => {
  it('keeps a copy of its own for every change, also for two in one second', () => {
    const { data, processes } = slicerFolder(PARENTS);
    const settings = join(workDir(), 'settings.json');
    expect(hush(['slicer', 'install', '--folder', data, '--yes'], undefined, { HUSH_CONFIG: settings }).code).toBe(0);
    // Every name a copy made in the next half minute would take is taken.
    const backups = join(settings, '..', 'backups');
    const taken = Array.from({ length: 30 }, (_, i) => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000 + i * 1000).toISOString().slice(0, 19).replace('T', '-').replaceAll(':', ''));
    for (const stamp of taken) {
      mkdirSync(join(backups, `snapmaker-orca-${stamp}`), { recursive: true });
      writeFileSync(join(backups, `snapmaker-orca-${stamp}`, 'Mine.json'), 'an earlier copy');
    }
    const removed = hush(['slicer', 'remove', '--folder', data, '--yes'], undefined, { HUSH_CONFIG: settings });
    expect(removed).toMatchObject({ code: 0, stderr: '' });
    const copy = /as they were: (.+)/.exec(removed.stdout)?.[1] as string;
    expect(readdirSync(copy)).toHaveLength(3 * PARENTS.length + 1);
    expect(readdirSync(processes)).toEqual(['Mine.json']);
    expect(readFileSync(join(backups, `snapmaker-orca-${taken[29]}`, 'Mine.json'), 'utf8')).toBe('an earlier copy');
  });

  it('puts the presets this slicer can load into the owner\'s folder after a yes, keeps a copy, and takes only its own out', () => {
    const { data, processes } = slicerFolder(PARENTS.slice(1));
    const env = { HUSH_CONFIG: join(workDir(), 'settings.json') };
    const asked = hush(['slicer', 'install', '--folder', data], undefined, env);
    expect(asked.code).toBe(2);
    expect(asked.stderr).toContain('Add --yes to go ahead');
    expect(readdirSync(processes)).toEqual(['Mine.json']);

    const count = 3 * (PARENTS.length - 1);
    const done = hush(['slicer', 'install', '--folder', data, '--yes'], undefined, env);
    expect(done.stderr).toBe('');
    expect(done.stdout).toContain(`Put ${count} Hush presets into Snapmaker Orca.`);
    expect(done.stdout).toContain('3 were left out');
    expect(readdirSync(processes)).toHaveLength(count + 1);
    const backup = /as they were: (.+)/.exec(done.stdout)?.[1] as string;
    expect(readdirSync(backup)).toEqual(['Mine.json']);
    const one = hushPresets('night')[3];
    expect(readFileSync(join(processes, one?.file as string), 'utf8')).toBe(one?.text);
    expect(hush(['slicer', 'install', '--folder', data], undefined, env).stdout).toContain(`All ${count} Hush presets are in Snapmaker Orca already`);

    expect(hush(['slicer', 'remove', '--folder', data, '--yes'], undefined, env).stdout).toContain(`Took ${count} Hush presets out`);
    expect(readdirSync(processes)).toEqual(['Mine.json']);
  });

  it('puts in the twins of its own presets where OrcaSlicer keeps those packed in one file', () => {
    const data = join(workDir(), 'OrcaSlicer');
    mkdirSync(join(data, 'system'), { recursive: true });
    writeFileSync(join(data, 'OrcaSlicer.conf'), '{"app":{}}');
    // As PresetCacheFormat.cpp writes a text: eight bytes of length, then the text. One preset is not in this version.
    const parents = parentsOf('orcaslicer');
    const text = (value: string): Buffer => Buffer.concat([Buffer.from(new BigUint64Array([BigInt(Buffer.byteLength(value))]).buffer), Buffer.from(value)]);
    writeFileSync(join(data, 'system', 'Snapmaker.opc'), Buffer.concat([Buffer.from('ZCRO'), ...parents.slice(1).map(text), text(`${parents[0]} and more`)]));
    const env = { HUSH_CONFIG: join(workDir(), 'settings.json') };
    const done = hush(['slicer', 'install', '--folder', data, '--level', 'night', '--yes'], undefined, env);
    expect(done).toMatchObject({ code: 0, stderr: '' });
    expect(done.stdout).toContain(`Put ${parents.length - 1} Hush presets into OrcaSlicer.\n1 were left out`);
    expect(done.stdout).toContain('"Hush Night 0.20 Standard @Snapmaker U1 (0.4 nozzle)"');
    const files = readdirSync(join(data, 'user', 'default', 'process'));
    expect(files).toHaveLength(parents.length - 1);
    expect(files).not.toContain(`Hush Night ${parents[0]}.json`);
    expect(hush(['doctor', '--folder', data, '--no-printer'], undefined, env).stdout).toContain(`${parents.length - 1} in the slicer.`);
  });

  it("makes a preset of the owner's own profile from a print, and puts it into the slicer after a yes", () => {
    const { data, processes } = slicerFolder(PARENTS);
    const dir = workDir();
    copyFixture('quad-4t-pla.gcode', dir);
    const env = { HUSH_CONFIG: join(workDir(), 'settings.json') };
    const written = hush(['slicer', 'preset', 'quad-4t-pla.gcode'], dir, env);
    expect(written.code).toBe(0);
    const file = readdirSync(dir).find((name) => name.endsWith('.json')) as string;
    const preset = JSON.parse(readFileSync(join(dir, file), 'utf8')) as Record<string, string>;
    expect(preset).toMatchObject({ type: 'process', from: 'User', internal_solid_infill_pattern: 'concentric' });
    expect(file).toBe(`${preset['name']}.json`);
    // Only the settings that jolt less: no limit of a level is in it.
    expect(preset['travel_speed']).toBeUndefined();

    const install = ['slicer', 'preset', 'quad-4t-pla.gcode', '--level', 'silent', '--install', '--folder', data];
    expect(hush(install, dir, env).code).toBe(2);
    expect(readdirSync(processes)).toEqual(['Mine.json']);
    expect(hush([...install, '--yes'], dir, env).stdout).toContain('Close Snapmaker Orca and open it again.');
    const [quieter] = readdirSync(processes).filter((name) => name !== 'Mine.json');
    expect(JSON.parse(readFileSync(join(processes, quieter as string), 'utf8'))).toMatchObject({ travel_speed: '120', internal_solid_infill_pattern: 'concentric' });
  });

  it('refuses a slicer without the U1, and a folder that is not one', () => {
    const { data } = slicerFolder([]);
    const run = hush(['slicer', 'install', '--folder', data, '--yes']);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain('add the U1 as a printer');
    expect(hush(['slicer', '--folder', workDir()]).stderr).toContain('is not the data folder');
  });

  it('prints a line that does what it says when it is started the way the slicer starts it', () => {
    const { data } = slicerFolder(PARENTS);
    const run = hush(['slicer', '--folder', data, '--level', 'silent', '--add-at-most', '3h']);
    expect(run.code).toBe(0);
    const line = (run.stdout.split('\n')[1] as string).trim();
    const file = copyFixture('box-1t-pla.gcode', workDir(), 'with a space.gcode.pp');
    // PostProcessor.cpp: on Windows the words are read by CommandLineToArgvW, elsewhere the shell reads the line. The path comes last.
    const result =
      process.platform === 'win32'
        ? spawnSync(splitLine(line)[0] as string, [...splitLine(line).slice(1), file], { env: testEnv(), encoding: 'utf8' })
        : spawnSync('/bin/sh', ['-c', `${line} '${file}'`], { env: testEnv(), encoding: 'utf8' });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(isHushed(read(file))).toBe(true);
    expect(readHushHeader(read(file))?.lines.join('\n')).toMatch(/silent/i);
  });

  it('a mistake in the options shows now, and not at the first export', () => {
    expect(hush(['slicer', '--level', 'loud']).code).toBe(2);
    expect(hush(['slicer', 'install', '--accel', '900']).stderr).toContain('--accel does not go with hush slicer install');
  });
});

describe('a command line for another program', () => {
  it.each([
    ['win32', ['C:\\Program Files\\Hush\\hush.exe', '--in-place', 'a "b" c', 'ends in\\', '\\\\server\\share\\a', 'x\\"y', '20:00-22:00=evening,22:00-07:00=silent', '']],
    ['linux', ['/opt/my tools/hush', '--in-place', "it's", 'a "b"', '$HOME', '']],
  ] as const)('%s: comes apart into the same words', (platform, words) => {
    expect(splitLine(commandLine(words, platform), platform)).toEqual([...words]);
  });
});

describe('a path in a command to copy', () => {
  const HARMLESS = ['box_hush.gcode', 'D:\\prints\\box_hush.gcode', "Tom's lid & box, 50%.gcode"];
  const DANGEROUS = ['a$(Set-Content ran x).gcode', 'a`calc`.gcode', 'a\u201d; Set-Content ran x; \u201c.gcode'];

  it('is one word, or left to type where no quotes hold', () => {
    expect(HARMLESS.map((path) => pathToType(path, 'win32'))).toEqual(['box_hush.gcode', 'D:\\prints\\box_hush.gcode', `"Tom's lid & box, 50%.gcode"`]);
    expect(DANGEROUS.map((path) => pathToType(path, 'win32'))).toEqual(['<file>', '<file>', '<file>']);
    for (const path of [...HARMLESS, ...DANGEROUS]) expect(splitLine(pathToType(path, 'linux'), 'linux')).toEqual([path]);
  });

  // With the shell itself: what it takes a line for is its own business.
  it.runIf(process.platform === 'win32')('PowerShell takes every folder name as one word', () => {
    for (const word of ["C:\\it's\\hush.exe", 'C:\\a\u2019; Write-Output ran; \u2018\\hush.exe', 'C:\\$(Write-Output ran)\\hush.exe']) {
      const said = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(powershellLine([word]).replace(/^& /, '[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes((Write-Output ') + ')))', 'utf16le').toString('base64')], { encoding: 'utf8' });
      expect(Buffer.from(said.stdout.trim(), 'base64').toString('utf16le')).toBe(word);
    }
  });
});
