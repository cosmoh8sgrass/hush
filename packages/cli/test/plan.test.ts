import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HushReport, Start } from '@u1-hush/core';
import { afterAll, describe, expect, it } from 'vitest';
import { CORPUS, cleanWorkDirs, copyFixture, fixture, hush, workDir } from './run.js';

afterAll(cleanWorkDirs);

const DUO = join(CORPUS, 'duo-2t-pla-petg.gcode');
const NIGHT = ['--quiet-hours', '22:00-07:00'];

interface Plan {
  starts: Start[];
  best: Start | null;
  latest: Start | null;
  startRoutineSeconds: number;
}

function plan(args: readonly string[]): Plan {
  const run = hush(['plan', DUO, ...args, '--json']);
  expect(run.stderr).toBe('');
  return JSON.parse(run.stdout) as Plan;
}

/** What the engine does with the same print and options. */
function real(args: readonly string[]): HushReport {
  const run = hush([DUO, ...args, '--json', '-o', join(workDir(), 'quiet.gcode')]);
  expect(run.code).toBe(0);
  return (JSON.parse(run.stdout) as { plates: { report: HushReport }[] }).plates[0]?.report as HushReport;
}

const warned = (report: HushReport): boolean => report.warnings.some(({ code }) => code === 'start-not-quiet');
/** The clock of this computer, the way `--start` takes it. */
const typed = (at: number): string => {
  const d = new Date(at - new Date(at).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
};

describe('hush plan', () => {
  it.each([
    ['before the quiet hours', '2026-12-22T21:20', NIGHT],
    ['inside them', '2026-12-22T23:00', NIGHT],
    ['at their end', '2026-12-23T06:20', NIGHT],
    ['in the day', '2026-12-23T12:00', NIGHT],
    ['with a level for each window and walls slowed', '2026-12-22T21:30', ['--quiet-hours', '20:00-22:00=evening,22:00-07:00=silent', '--no-protect-surface']],
    ['with own limits', '2026-12-22T21:20', [...NIGHT, '--travel', '150', '--accel', '1500']],
  ])('says of a start %s what the engine then does', (_, start, options) => {
    const { starts } = plan(['--start', start, ...options]);
    const [first] = starts as [Start];
    const report = real(['--start', start, ...options]);
    expect(first.at).toBe(report.startAt);
    // A preview does not see the few moves where the level changes.
    expect(Math.abs(first.seconds - report.after.time)).toBeLessThan(5);
    expect(Math.abs(first.added - report.timeAddedSeconds)).toBeLessThan(5);
    expect(Math.abs(first.quietSeconds - report.quietSeconds)).toBeLessThan(5);
    expect(first.loudStart && first.quietSeconds > 0).toBe(warned(report));
  });

  it('has a row for the start and one for every hour of the next day, and the best start keeps the start routine out of the quiet hours', () => {
    const { starts, best } = plan(['--start', '2026-12-22T23:30', ...NIGHT]);
    expect(starts).toHaveLength(25);
    expect(typed((starts[1] as Start).at)).toBe('2026-12-23T00:00');
    expect(typed((starts[24] as Start).at)).toBe('2026-12-23T23:00');

    const at = typed((best as Start).at);
    expect(at.startsWith('2026-12-23T07:')).toBe(true);
    expect(warned(real(['--start', at, ...NIGHT]))).toBe(false);
    // It is the first such start: ten minutes sooner, the routine still touches the quiet hours.
    const { starts: sooner } = plan(['--start', typed((best as Start).at - 600_000), ...NIGHT]);
    expect((sooner[0] as Start).loudStart).toBe(true);

    expect(plan(['--start', '2026-12-22T12:00', ...NIGHT]).best).toEqual(plan(['--start', '2026-12-22T12:00', ...NIGHT]).starts[0]);
  });

  it('finds the latest start that makes a finish time at the level asked for', () => {
    const by = ['--finish-by', '2026-12-23T00:30', ...NIGHT];
    const { latest, best } = plan(['--start', '2026-12-22T20:00', ...by]);
    expect(typed((best as Start).at)).toBe('2026-12-22T20:00');
    const at = (latest as Start).at;
    // Started later than this the routine is in the quiet hours, so it is not the last that would be in time.
    expect((latest as Start).loudStart).toBe(false);
    expect(real(['--start', typed(at), ...by]).finishBy).toMatchObject({ met: true, loosened: false });

    // Asked in the night there is only a start with the routine in it, right up to the time the limits have to give way.
    const night = plan(['--start', '2026-12-22T22:30', ...by]);
    expect(night.best).toBeNull();
    const last = (night.latest as Start).at;
    expect(real(['--start', typed(last), ...by]).finishBy).toMatchObject({ met: true, loosened: false });
    expect(real(['--start', typed(last + 300_000), ...by]).finishBy).toMatchObject({ met: true, loosened: true });
  });

  it('tells it in words, with the quiet hours from the settings', () => {
    const settings = join(workDir(), 'settings.json');
    writeFileSync(settings, JSON.stringify({ level: 'silent', 'quiet-hours': '22:00-07:00' }));
    const run = hush(['plan', DUO, '--start', '2026-12-22T23:30'], undefined, { HUSH_CONFIG: settings });
    expect(run).toMatchObject({ code: 0, stderr: '' });
    expect(run.stdout).toContain('duo-2t-pla-petg.gcode: Silent during quiet hours 22:00-07:00.');
    expect(run.stdout).toMatch(/^Best start: Wed 07:\d\d, done Wed 0\d:\d\d\./m);
    expect(run.stdout).toContain('Started Tue 23:30 it would be done Wed 00:');
    expect(run.stdout).toMatch(/with the same options and --wait-until 2026-12-23T07:\d\d$/m);
    expect(run.stdout).toContain('From your settings: level silent, quiet-hours 22:00-07:00');
  });

  it('leaves the starts that miss a finish time out of the table', () => {
    const run = hush(['plan', DUO, ...NIGHT, '--start', '2026-12-22T22:30', '--finish-by', '2026-12-23T02:00']);
    expect(run.stdout.match(/^(Tue|Wed) \d\d:\d\d(?= )/gm)).toEqual(['Tue 22:30', 'Tue 23:00', 'Wed 00:00', 'Wed 01:00']);
    // The print takes 51 minutes, so 01:05 is the last round five minutes that will do.
    expect(run.stdout).toContain('Latest start to be done by Wed 02:00 without loosening the limits: Wed 01:05, with the start routine in the quiet hours.');
  });

  it('asks for the quiet hours, and refuses what hush would refuse', () => {
    const none = hush(['plan', DUO]);
    expect(none.code).toBe(2);
    expect(none.stderr).toContain('needs your quiet hours');
    const cut = join(workDir(), 'cut.gcode');
    writeFileSync(cut, fixture('duo-2t-pla-petg.gcode').subarray(0, 400_000));
    const refused = hush(['plan', cut, ...NIGHT]);
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain('This print is not complete');
  });
});

describe('hush plan for a print that pauses for its owner', () => {
  it('finds a start that keeps the pause out of the quiet hours, and says when it would come', () => {
    const text = readFileSync(DUO, 'latin1').split(';LAYER_CHANGE\n');
    const file = join(workDir(), 'paused.gcode');
    writeFileSync(file, text.map((part, i) => (i === text.length - 5 ? `;PAUSE_PRINT\nM600\n${part}` : part)).join(';LAYER_CHANGE\n'), 'latin1');
    const args = [file, ...NIGHT, '--start', '2026-12-22T21:20'];
    const { starts, best } = JSON.parse(hush(['plan', ...args, '--json']).stdout) as Plan;
    const [first] = starts as [Start];
    expect(first.loudStart).toBe(false);
    expect(first.nightPauses).toHaveLength(1);
    expect(best!.nightPauses).toEqual([]);
    expect(best!.at).toBeGreaterThan(first.at);

    const run = hush(['plan', ...args]);
    expect(run.stdout).toMatch(/^Tue 21:20 .*pauses for you at (Tue|Wed) \d\d:\d\d$/m);
    expect(run.stdout).toContain('No other start with the start routine and the pauses outside the quiet hours is done sooner.');
  });
});

describe('hush plan for a print with several colours', () => {
  const lines = (start: string): string => hush(['plan', join(CORPUS, 'quad-4t-pla.gcode'), ...NIGHT, '--start', start]).stdout;

  it('says how many tool changes each start puts into the night, and which start leaves far fewer there', () => {
    const evening = lines('2026-12-22T21:15');
    expect(evening).toMatch(/^Start +Finish +Takes +Added +Quiet +Tool changes in it$/m);
    expect(evening).toMatch(/^Wed 02:00 .* 120 +start routine in quiet hours$/m);
    expect(evening).toMatch(/^Wed 12:00 .*none +none$/m);
    expect(evening).toMatch(/^Of its 120 tool changes, \d\d fall into the quiet hours with the best start, and none when started Wed 07:\d\d \(done Wed 08:\d\d\)\./m);
  });

  it('has nothing to say of a print that is done before the night', () => {
    expect(lines('2026-12-22T12:00')).not.toContain('Of its 120 tool changes');
  });
});

describe('hush plan with several prints', () => {
  const files = (dir: string): void => {
    copyFixture('quad-4t-pla.gcode', dir, 'long.gcode');
    copyFixture('box-1t-pla.gcode', dir, 'short.gcode');
  };
  interface Queue {
    prints: Array<Start & { input: string; output?: string | null }>;
    finish: number;
    asGiven: number;
  }

  it('puts the print that can run into the night last, and --make writes each file for its own start', () => {
    const dir = workDir();
    files(dir);
    // Either order ends in the quiet hours. With the short print last, that one has to wait until morning.
    const run = hush(['plan', 'long.gcode', 'short.gcode', '--start', '2026-12-22T20:50', ...NIGHT, '--make', '--json'], dir);
    expect(run).toMatchObject({ code: 0, stderr: '' });
    const { prints, finish, asGiven } = JSON.parse(run.stdout) as Queue;
    expect(prints.map(({ input }) => input)).toEqual(['short.gcode', 'long.gcode']);
    expect(asGiven - finish).toBeGreaterThan(6 * 3600_000);
    // Done before the quiet hours, so there is nothing to make of it.
    expect(prints[0]).toMatchObject({ quietSeconds: 0, output: null });

    const made = prints[1] as Queue['prints'][number];
    expect(made.output).toBe('long_hush.gcode');
    const alone = hush(['long.gcode', '--start', typed(made.at), ...NIGHT, '-o', 'alone.gcode', '--json'], dir);
    expect(readFileSync(join(dir, 'long_hush.gcode')).equals(readFileSync(join(dir, 'alone.gcode')))).toBe(true);
    const { report } = (JSON.parse(alone.stdout) as { plates: { report: HushReport }[] }).plates[0] as { report: HushReport };
    expect(Math.abs(made.finish - report.after.finishAt)).toBeLessThan(5000);
  });

  it('writes the prints for the calendar, with a call when the plate has to be changed', () => {
    const dir = workDir();
    files(dir);
    const run = hush(['plan', 'long.gcode', 'short.gcode', '--start', '2026-12-22T20:50', ...NIGHT, '--between', '20m', '--calendar', 'evening.ics'], dir);
    expect(run).toMatchObject({ code: 0 });
    expect(run.stdout).toContain('Wrote evening.ics.');
    expect(readdirSync(dir).sort()).toEqual(['evening.ics', 'long.gcode', 'short.gcode']);
    const calendar = readFileSync(join(dir, 'evening.ics'), 'utf8').replace(/\r\n /g, '');
    expect(calendar.match(/^SUMMARY:.*/gm)?.map((line) => line.trim())).toEqual(['SUMMARY:Start the 3D print short', 'SUMMARY:Change the plate: short off\\, long on', 'SUMMARY:3D print done: long']);
    expect(calendar).toMatch(/DESCRIPTION:Start long at 21:\d\d\. It is done at 2[23]:\d\d/);
  });

  it('says in words how much sooner everything is done, and writes nothing unless asked', () => {
    const dir = workDir();
    files(dir);
    const run = hush(['plan', 'long.gcode', 'short.gcode', '--start', '2026-12-22T20:50', ...NIGHT, '--between', '20m'], dir);
    expect(run.stdout).toContain('2 prints. Night during quiet hours 22:00-07:00. 20 min to change the plate, and nobody does it in the quiet hours.');
    expect(run.stdout).toMatch(/^1  short\.gcode  Tue 20:50  Tue 21:\d\d/m);
    expect(run.stdout).toMatch(/^2  long\.gcode   Tue 21:\d\d  Tue 2[23]:\d\d.*\+/m);
    expect(run.stdout).toMatch(/Everything is done Tue 2[23]:\d\d\. In the order you gave it would be Wed 0[78]:\d\d, \d+ h/);
    expect(run.stdout).toContain('hush short.gcode --start 2026-12-22T20:50');
    expect(readdirSync(dir).sort()).toEqual(['long.gcode', 'short.gcode']);
  });

  it.each([
    [['--finish-by', '08:00'], '--finish-by goes with one print'],
    [['--between', 'soon'], 'is not a length of time'],
    [['--calendar', 'evening.txt'], 'It ends in .ics'],
  ])('refuses %j', (options, message) => {
    const dir = workDir();
    files(dir);
    const run = hush(['plan', 'long.gcode', 'short.gcode', ...NIGHT, ...options], dir);
    expect(run.code).toBe(2);
    expect(run.stderr).toContain(message);
  });
});
