import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { cleanWorkDirs, hush, workDir } from './run.js';

afterAll(cleanWorkDirs);

const PACK = readFileSync(new URL('../../../firmware/hush.cfg', import.meta.url), 'utf8').replaceAll('\r\n', '\n');

it('writes the macro pack with the hours in it, and changes nothing else in it', () => {
  const dir = workDir();
  // Two arguments, as PowerShell hands over a list with a comma that nobody put in quotes.
  const run = hush(['night', '19:00-22:00=silent', '22:00-24:00', 'sun', 'off', '--level', 'evening', '-o', 'hush.cfg'], dir);
  expect(run).toMatchObject({ code: 0, stderr: '' });
  expect(run.stdout).toMatch(/Mon to Sat 19:00 to 22:00 silent, 22:00 to 24:00 evening\. Sun none\./);
  const written = readFileSync(join(dir, 'hush.cfg'), 'utf8').split('\n');
  const shipped = PACK.split('\n');
  expect(written).toHaveLength(shipped.length);
  expect(written.filter((line, i) => line !== shipped[i])).toEqual(["variable_night_hours: '19:00-22:00=silent,22:00-24:00=evening sun off'"]);
});

it('does not write over a file unless told to', () => {
  const dir = workDir();
  expect(hush(['night', '22:00-07:00', '-o', 'hush.cfg'], dir).code).toBe(0);
  const first = readFileSync(join(dir, 'hush.cfg'), 'utf8');
  const again = hush(['night', '21:00-07:00', '-o', 'hush.cfg'], dir);
  expect(again.code).toBe(1);
  expect(again.stderr).toMatch(/already there/);
  expect(readFileSync(join(dir, 'hush.cfg'), 'utf8')).toBe(first);
  expect(hush(['night', '21:00-07:00', '-o', 'hush.cfg', '--force'], dir).code).toBe(0);
  expect(readFileSync(join(dir, 'hush.cfg'), 'utf8')).toContain("variable_night_hours: '21:00-07:00=night'");
  expect(readdirSync(dir)).toEqual(['hush.cfg']);
});

it('says what is wrong with hours it cannot read, and writes nothing', () => {
  const dir = workDir();
  const run = hush(['night', '22:00-07:00', 'sat', '-o', 'hush.cfg'], dir);
  expect(run.code).toBe(2);
  expect(run.stderr).toMatch(/The last days have no hours\. Say which, or off\./);
  expect(readdirSync(dir)).toEqual([]);
});

it('puts limits of your own and the chamber light into the file', () => {
  const dir = workDir();
  const run = hush(['night', '19:00-22:00=evening', '22:00-07:00', '--travel', '250', '--cover-fan', '0%', '--level', 'silent', '--light-off', '-o', 'hush.cfg'], dir);
  expect(run).toMatchObject({ code: 0, stderr: '' });
  expect(run.stdout).toMatch(/Your own limits: 250 mm\/s top speed, top cover fan at 0 %, the rest as silent\./);
  expect(run.stdout).toMatch(/The camera then sees nothing/);
  const written = readFileSync(join(dir, 'hush.cfg'), 'utf8');
  expect(written).toContain("\nvariable_night_hours: '19:00-22:00=evening,22:00-07:00=own'\n");
  expect(written).toContain("\nvariable_own: {'base': 'silent', 'velocity': 250, 'cover_fan': 0}\n");
  expect(written).toContain('\nvariable_light_off: True\n');
});

it.each([
  [['22:00-07:00=night', '--travel', '250'], /None of these hours use your own limits/],
  [['22:00-07:00=own'], /Say what your own limits are/],
  [['22:00-07:00', '--travel', '120'], /--travel "120": The top speed goes from 170 to 500/],
  [['22:00-07:00', '--print-speed', '60'], /works on files only/],
  [['22:00-07:00', '--avoid', '120-180'], /works on files only/],
])('refuses limits a printer cannot hold: %j', (args, message) => {
  const dir = workDir();
  const run = hush(['night', ...args, '-o', 'hush.cfg'], dir);
  expect(run.code).toBe(2);
  expect(run.stderr).toMatch(message);
  expect(readdirSync(dir)).toEqual([]);
});
