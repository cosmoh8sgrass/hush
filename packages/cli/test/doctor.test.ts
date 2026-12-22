import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { commandLine } from '../src/self.js';
import { cleanWorkDirs, copyFixture, fixture, hush, workDir } from './run.js';

afterAll(cleanWorkDirs);

interface Report {
  wrong: number;
  findings: Array<{ about: string; verdict: string; text: string; todo?: string }>;
}

function doctor(args: string[], cwd: string, env: Record<string, string> = {}): Report & { code: number | null } {
  const run = hush(['doctor', '--json', ...args], cwd, env);
  expect(run.stderr).toBe('');
  return { code: run.code, ...(JSON.parse(run.stdout) as Report) };
}

/** A slicer whose owner has these lines as post-processing scripts, one preset for each. */
function slicerWith(lines: Record<string, string>): string {
  const data = workDir();
  const processes = join(data, 'user', 'default', 'process');
  mkdirSync(processes, { recursive: true });
  mkdirSync(join(data, 'system'));
  writeFileSync(join(data, 'system', 'Snapmaker.json'), JSON.stringify({ process_list: [{ name: '0.20mm Standard @Snapmaker U1 (0.4 nozzle)' }] }));
  for (const [name, line] of Object.entries(lines)) writeFileSync(join(processes, `${name}.json`), JSON.stringify({ name, post_process: [line] }));
  return data;
}

describe('hush doctor', () => {
  it('reads the script lines of the slicer the way the slicer does, and says what is wrong with each', () => {
    const good = hush(['slicer', '--level', 'night']).stdout.split('\n')[1]?.trim() as string;
    const data = slicerWith({
      Good: good,
      Gone: commandLine([join(workDir(), 'hush.exe'), '--in-place']),
      Idle: good.replace(' --in-place', ''),
      Typo: good.replace('--level night', '--level loud'),
      Other: '/usr/bin/other-script --in-place',
    });
    const report = doctor(['--folder', data, '--no-printer'], data);
    const about = (name: string): Report['findings'][number] | undefined => report.findings.find((one) => one.about === 'Script line' && one.text.includes(`"${name}"`));
    expect(about('Good')?.verdict).toBe('ok');
    expect(about('Gone')).toMatchObject({ verdict: 'wrong', text: expect.stringContaining('which is not there') as string });
    expect(about('Idle')).toMatchObject({ verdict: 'wrong', todo: 'Add --in-place to the line.' });
    expect(about('Typo')).toMatchObject({ verdict: 'wrong', text: expect.stringContaining('"loud" is not a level') as string });
    expect(about('Other')).toBeUndefined();
    expect(report).toMatchObject({ wrong: 3, code: 1 });
  });

  it('keeps why an export from the slicer was refused, until one works', () => {
    const dir = workDir();
    const env = { HUSH_CONFIG: join(dir, 'own', 'settings.json') };
    const data = slicerWith({});
    const last = (): string | undefined => doctor(['--folder', data, '--no-printer'], dir, env).findings.find((one) => one.about === 'Last export')?.text;
    writeFileSync(join(dir, 'bad.gcode.pp'), 'not a print');
    copyFixture('box-1t-pla.gcode', dir, 'good.gcode.pp');

    // By hand the reason is on the screen, and nothing is kept.
    expect(hush(['--in-place', 'bad.gcode.pp'], dir, env).code).toBe(1);
    expect(existsSync(dirname(env.HUSH_CONFIG))).toBe(false);
    expect(hush(['--in-place', 'bad.gcode.pp'], dir, { ...env, SLIC3R_PP_HOST: 'File' }).code).toBe(1);
    expect(last()).toContain('bad.gcode.pp: This does not look like a sliced print');
    expect(hush(['--in-place', 'good.gcode.pp'], dir, { ...env, SLIC3R_PP_HOST: 'File' }).code).toBe(0);
    expect(last()).toBeUndefined();
  });

  it('looks at the files it is given, the settings and the printer', () => {
    const dir = workDir();
    const data = slicerWith({});
    const good = fixture('box-1t-pla.gcode');
    writeFileSync(join(dir, 'half.gcode'), good.subarray(0, good.length / 2));
    writeFileSync(join(dir, 'other.gcode'), Buffer.from(good).toString('latin1').replaceAll('Snapmaker U1', 'Other Printer'), 'latin1');
    copyFixture('box-1t-pla.gcode', dir);
    writeFileSync(join(dir, 'settings.json'), '{"level":"loud"}');
    const report = doctor(['--folder', data, '--printer', '127.0.0.1:9', 'half.gcode', 'other.gcode', 'box-1t-pla.gcode'], dir, { HUSH_CONFIG: join(dir, 'settings.json') });
    const files = report.findings.filter((one) => one.about === 'File');
    expect(files.map((one) => one.verdict)).toEqual(['wrong', 'wrong', 'note']);
    expect(files[0]?.text).toContain('is not complete');
    expect(files[1]?.text).toContain('sliced for "Other Printer"');
    expect(files[2]?.todo).toContain('box-1t-pla.gcode');
    expect(report.findings.find((one) => one.about === 'Settings')?.verdict).toBe('wrong');
    expect(report.findings.find((one) => one.about === 'Printer')).toMatchObject({ verdict: 'wrong', text: 'No answer from http://127.0.0.1:9.' });

    const fine = hush(['doctor', '--folder', data, '--no-printer', 'box-1t-pla.gcode'], dir);
    expect(fine.code).toBe(0);
    expect(fine.stdout).toContain('Nothing is wrong. Nothing was changed.');
  });
});
