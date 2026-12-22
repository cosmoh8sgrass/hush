import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ownLimits } from '@u1-hush/core';
import type { HushOptions } from '@u1-hush/core';
import { afterAll, describe, expect, it } from 'vitest';
import { cleanWorkDirs, copyFixture, fixture, hush, library, read, same, workDir } from './run.js';

afterAll(cleanWorkDirs);

const START = '2026-12-22T22:30';
const PRINT = 'box-1t-pla.gcode';

/** A folder with a print and a settings file in it, and the command run there with those settings. */
function withSettings(settings: Record<string, string>): { dir: string; run: (args: string[]) => ReturnType<typeof hush>; config: string } {
  const dir = workDir();
  copyFixture(PRINT, dir);
  const config = join(dir, 'settings.json');
  writeFileSync(config, JSON.stringify(settings));
  return { dir, config, run: (args) => hush(args, dir, { HUSH_CONFIG: config }) };
}

const NIGHTLY = { level: 'silent', 'quiet-hours': '22:40-07:00', travel: '150', 'light-off': 'yes' };
const HOURS = [{ start: '22:40', end: '07:00' }];

describe('hush config', () => {
  it('sets, shows and puts back a setting, in a file of plain option names', () => {
    const dir = workDir();
    const config = join(dir, 'new', 'settings.json');
    const run = (...args: string[]) => hush(['config', ...args], dir, { HUSH_CONFIG: config });
    expect(run('level', 'silent')).toMatchObject({ code: 0, stderr: '' });
    // PowerShell hands an unquoted comma over as two words.
    expect(run('quiet-hours', '20:00-22:00=evening', '22:00-07:00').code).toBe(0);
    expect(JSON.parse(readFileSync(config, 'utf8'))).toEqual({ level: 'silent', 'quiet-hours': '20:00-22:00=evening,22:00-07:00' });
    const shown = run().stdout;
    expect(shown).toMatch(/^level +silent +your settings$/m);
    expect(shown).toMatch(/^light-off +no +Hush$/m);
    expect(shown).toContain(config);
    expect(run('quiet-hours', 'off').code).toBe(0);
    expect(JSON.parse(readFileSync(config, 'utf8'))).toEqual({ level: 'silent' });
    expect(run('clear').code).toBe(0);
    expect(existsSync(config)).toBe(false);
  });

  it.each([
    ['a level there is none of', ['level', 'loud']],
    ['a fan set to a word', ['aux-fan', 'off']],
    ['a printer address with a password in it', ['printer', 'http://owner:secret@192.168.1.50']],
    ['a setting there is none of', ['volume', '11']],
  ])('refuses %s and writes nothing', (_label, words) => {
    const dir = workDir();
    const config = join(dir, 'settings.json');
    const run = hush(['config', ...words], dir, { HUSH_CONFIG: config });
    expect(run.code).toBe(2);
    expect(existsSync(config)).toBe(false);
  });
});

describe('settings in a run', () => {
  const CASES: Array<[string, string[], HushOptions, string[]]> = [
    [
      'used when nothing is typed',
      [],
      { level: ownLimits('silent', { travelSpeed: 150 }), quietHours: HOURS, lightOff: true },
      ['level', 'quiet-hours', 'light-off', 'travel'],
    ],
    // Own limits are changes to the level they were set with, so another level comes without them.
    ['a typed level wins, without the own limits of the other one', ['--level', 'evening'], { level: 'evening', quietHours: HOURS, lightOff: true }, ['quiet-hours', 'light-off']],
    ['--quiet-hours off quiets the whole print', ['--quiet-hours', 'off'], { level: ownLimits('silent', { travelSpeed: 150 }), lightOff: true }, ['level', 'light-off', 'travel']],
    ['--no-light-off', ['--no-light-off', '--travel', 'sliced'], { level: ownLimits('silent', { travelSpeed: null }), quietHours: HOURS }, ['level', 'quiet-hours']],
    ['--no-settings', ['--no-settings'], { level: 'night' }, []],
    ['an A/B test has no quiet hours', ['--ab', '--level', 'night'], { level: 'night', abTest: true, lightOff: true }, ['light-off']],
  ];
  it.each(CASES)('%s', (_label, typed, options, used) => {
    const { dir, run } = withSettings(NIGHTLY);
    const result = run([PRINT, ...typed, '--start', START, '-o', 'out.gcode', '--json']);
    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(same(read(join(dir, 'out.gcode')), library(fixture(PRINT), PRINT, { ...options, startAt: Date.parse(START) }).saved)).toBe(true);
    const { settings } = JSON.parse(result.stdout) as { settings: Record<string, string> };
    expect(Object.keys(settings)).toEqual(used);
  });

  it('the report says which values came from the settings', () => {
    const { run } = withSettings({ level: 'evening' });
    expect(run([PRINT, '--start', START]).stdout).toContain('\nFrom your settings: level evening. "hush config" shows and changes them.\n');
    expect(run([PRINT, '--start', START, '--level', 'evening']).stdout).not.toContain('From your settings');
  });

  it('the printer in the settings is used by send and --to-printer, and an address that is typed wins', () => {
    const { run } = withSettings({ printer: '127.0.0.1:1' });
    expect(run(['send', PRINT]).stderr).toContain('No printer answered at http://127.0.0.1:1.');
    expect(run([PRINT, '--to-printer', '--quiet']).stderr).toContain('No printer answered at http://127.0.0.1:1.');
    expect(run(['send', PRINT, '--printer', '127.0.0.1:2']).stderr).toContain('No printer answered at http://127.0.0.1:2.');
    // Writing the macro file here has no use for a printer.
    expect(run(['night', '22:00-07:00', '-o', 'hush.cfg']).code).toBe(0);
    const none = hush([PRINT, '--to-printer'], withSettings({}).dir);
    expect(none).toMatchObject({ code: 2 });
    expect(none.stderr).toContain('hush config printer <address>');
  });

  it.each([
    ['broken text', '{ "level": ', /cannot be read/],
    ['a name Hush does not know', '{ "leval": "silent" }', /has "leval" in it/],
    ['a value that cannot be used', '{ "level": "loud" }', /"loud" is not a level/],
  ])('a settings file with %s stops the run: a print must not turn out loud because of a typing mistake', (_label, text, message) => {
    const { dir, run, config } = withSettings({});
    writeFileSync(config, text);
    const result = run([PRINT]);
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(message);
    expect(existsSync(join(dir, 'box-1t-pla_hush.gcode'))).toBe(false);
    expect(run(['config', 'clear']).code).toBe(0);
    expect(run([PRINT, '--quiet']).code).toBe(0);
  });
});
