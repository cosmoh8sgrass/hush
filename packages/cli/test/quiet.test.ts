import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { encodePlan } from '@u1-hush/acoustics';
import { HUSH_VERSION, ownLimits, planTimeline } from '@u1-hush/core';
import type { HushOptions } from '@u1-hush/core';
import { afterAll, describe, expect, it } from 'vitest';
import { SITE_URL } from '../src/site.js';
import { cleanWorkDirs, copyFixture, fixture, hush, library, read, same, workDir } from './run.js';

afterAll(cleanWorkDirs);

const FIXTURES = [
  ['box-1t-pla.gcode', 'box-1t-pla_hush.gcode'],
  ['box-1t-pla.gcode.3mf', 'box-1t-pla_hush.gcode.3mf'],
  ['box-1t-pla-normalhop.gcode', 'box-1t-pla-normalhop_hush.gcode'],
  ['duo-2t-pla-petg.gcode', 'duo-2t-pla-petg_hush.gcode'],
  ['quad-4t-pla.gcode', 'quad-4t-pla_hush.gcode'],
  ['quad-4t-pla.gcode.3mf', 'quad-4t-pla_hush.gcode.3mf'],
] as const;

// Read on this computer's clock by the command and by `Date.parse` alike, as quiet hours are.
const START = '2026-12-22T22:30';

describe('hush <file>', () => {
  it.each(FIXTURES)('%s: writes %s, byte for byte what the library makes', (name, expected) => {
    const dir = workDir();
    copyFixture(name, dir);
    const run = hush([name], dir);
    expect(run.stderr).toBe('');
    expect(run.code).toBe(0);
    expect(run.stdout).toContain(`Wrote ${expected}`);
    expect(readdirSync(dir).sort()).toEqual([name, expected].sort());
    const { saved } = library(fixture(name), name, { level: 'night' });
    expect(same(read(join(dir, expected)), saved)).toBe(true);
    // The input is never touched.
    expect(same(read(join(dir, name)), fixture(name))).toBe(true);
  });

  // Every case gives the start, so the report's clock times match as well as the file.
  const START_AT = Date.parse(START);
  const OPTION_CASES: Array<[string, string[], HushOptions]> = [
    ['--level silent', ['--level', 'silent'], { level: 'silent' }],
    [
      '--quiet-hours',
      ['--level', 'evening', '--quiet-hours', '23:00-06:00'],
      { level: 'evening', quietHours: [{ start: '23:00', end: '06:00' }] },
    ],
    [
      'two quiet windows',
      ['--quiet-hours', '23:00-23:20,23:40-06:00'],
      { level: 'night', quietHours: [{ start: '23:00', end: '23:20' }, { start: '23:40', end: '06:00' }] },
    ],
    [
      '--finish-by',
      ['--level', 'silent', '--finish-by', '2026-12-23T00:05'],
      { level: 'silent', finishBy: Date.parse('2026-12-23T00:05') },
    ],
    // Each against the default it overrides: walls are protected by default only when some layers stay as sliced.
    [
      '--no-protect-surface',
      ['--quiet-hours', '23:00-06:00', '--no-protect-surface'],
      { level: 'night', quietHours: [{ start: '23:00', end: '06:00' }], protectSurface: false },
    ],
    ['--protect-surface', ['--protect-surface'], { level: 'night', protectSurface: true }],
    ['--keep-aux-fan', ['--keep-aux-fan'], { level: 'night', limitAuxFan: false }],
    ['--keep-cover-fan', ['--keep-cover-fan'], { level: 'night', limitCoverFan: false }],
    ['--ab', ['--ab'], { level: 'night', abTest: true }],
    ['--ab-levels', ['--ab-levels'], { level: 'night', abTest: true, abLevels: ['evening', 'night', 'silent'] }],
    [
      'a level for each window',
      ['--level', 'silent', '--quiet-hours', '22:00-23:00=evening,23:00-06:00'],
      { level: 'silent', quietHours: [{ start: '22:00', end: '23:00', level: 'evening' }, { start: '23:00', end: '06:00' }] },
    ],
    [
      'other hours on some days',
      ['--quiet-hours', '23:00-06:00 fri-sat 23:30-09:00=silent'],
      { level: 'night', quietHours: [{ start: '23:00', end: '06:00', days: [0, 1, 2, 3, 6] }, { start: '23:30', end: '09:00', level: 'silent', days: [4, 5] }] },
    ],
    ['--add-at-most', ['--add-at-most', '6m'], { level: 'night', addAtMost: 360 }],
    ['--light-off', ['--light-off'], { level: 'night', lightOff: true }],
    [
      'own limits',
      ['--level', 'silent', '--travel', '240', '--accel=3000', '--aux-fan', '40%', '--cover-fan', 'sliced'],
      { level: ownLimits('silent', { travelSpeed: 240, accel: 3000, auxFanMax: 0.4, coverFanMax: null }) },
    ],
    ['speeds to avoid', ['--avoid', '120-180,60-80'], { level: ownLimits('night', { avoidSpeeds: [{ from: 60, to: 80 }, { from: 120, to: 180 }] }) }],
  ];

  it.each(OPTION_CASES)('%s gives the library output for the same options', (_label, args, options) => {
    const dir = workDir();
    copyFixture('quad-4t-pla.gcode', dir, 'print.gcode');
    const run = hush(['print.gcode', ...args, '--start', START, '-o', 'out.gcode', '--json'], dir);
    expect(run.stderr).toBe('');
    expect(run.code).toBe(0);
    const { saved, results } = library(fixture('quad-4t-pla.gcode'), 'print.gcode', { ...options, startAt: START_AT });
    expect(same(read(join(dir, 'out.gcode')), saved)).toBe(true);
    const json = JSON.parse(run.stdout) as { plates: Array<{ report: { after: { time: number }; switches: unknown[] } }> };
    expect(json.plates[0]?.report.after.time).toBe(results[0]?.report.after.time);
    expect(json.plates[0]?.report.switches).toEqual(JSON.parse(JSON.stringify(results[0]?.report.switches)));
  });

  it('--json prints one JSON document with the report, the plan for the meter and its link', () => {
    const dir = workDir();
    copyFixture('quad-4t-pla.gcode.3mf', dir);
    const run = hush(['quad-4t-pla.gcode.3mf', '--quiet-hours', '23:00-06:00', '--start', START, '--json'], dir);
    expect(run.code).toBe(0);
    const json = JSON.parse(run.stdout) as Record<string, unknown>;
    expect(Object.keys(json).sort()).toEqual(['changed', 'command', 'hush', 'inPlace', 'input', 'kind', 'output', 'plates', 'sent', 'settings', 'waitSeconds'].sort());
    expect(json).toMatchObject({
      hush: HUSH_VERSION,
      command: 'quiet',
      input: 'quad-4t-pla.gcode.3mf',
      kind: 'gcode3mf',
      output: 'quad-4t-pla_hush.gcode.3mf',
      inPlace: false,
      changed: true,
      sent: null,
      settings: {},
    });
    const plates = json['plates'] as Array<Record<string, unknown>>;
    expect(plates.map((p) => Object.keys(p).sort())).toEqual([['advice', 'changed', 'joltSources', 'meterLink', 'name', 'planCode', 'report']]);
    const { results } = library(fixture('quad-4t-pla.gcode.3mf'), 'quad-4t-pla.gcode.3mf', {
      level: 'night',
      quietHours: [{ start: '23:00', end: '06:00' }],
      startAt: Date.parse(START),
    });
    const report = results[0]?.report;
    if (report === undefined) throw new Error('the library made no report');
    const planCode = encodePlan(planTimeline(report));
    expect(planCode.startsWith('hp2~')).toBe(true);
    expect(plates[0]).toMatchObject({ name: 'plate_1.gcode', changed: true, planCode });
    expect(plates[0]?.['meterLink']).toBe(`${SITE_URL}/#/meter?plan=${encodeURIComponent(planCode)}`);
    expect(plates[0]?.['report']).toEqual(JSON.parse(JSON.stringify(report)));
  });

  it('--ab prints the blocks and the link that opens the meter with this plan', () => {
    const dir = workDir();
    copyFixture('box-1t-pla.gcode', dir);
    const run = hush(['box-1t-pla.gcode', '--ab', '--start', START], dir);
    expect(run.code).toBe(0);
    const { results } = library(fixture('box-1t-pla.gcode'), 'box-1t-pla.gcode', { level: 'night', abTest: true, startAt: Date.parse(START) });
    const report = results[0]?.report;
    if (report?.abBlocks == null) throw new Error('the library made no A/B blocks');
    const quiet = report.abBlocks.filter((block) => block.quiet).length;
    expect(run.stdout).toContain(`A/B test: ${report.abBlocks.length} blocks, ${quiet} of them at Night, the rest as sliced`);
    // Not a terminal here, so the link is printed and the QR code is not.
    expect(run.stdout).toContain(`\n${SITE_URL}/#/meter?plan=${encodeURIComponent(encodePlan(planTimeline(report)))}\n`);
    expect(run.stdout).not.toContain('\u2580');
  });

  it('writes nothing when no layer falls in the quiet hours, and says so', () => {
    const dir = workDir();
    copyFixture('box-1t-pla.gcode', dir);
    const args = ['box-1t-pla.gcode', '--quiet-hours', '03:00-04:00', '--start', '2026-12-22T10:00:00+05:30'];
    const text = hush(args, dir);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain('Nothing needed changing in box-1t-pla.gcode, so no new file was written.');
    const json = JSON.parse(hush([...args, '--json'], dir).stdout) as { changed: boolean; output: string | null };
    expect(json).toMatchObject({ changed: false, output: null });
    expect(readdirSync(dir)).toEqual(['box-1t-pla.gcode']);
  });

  it('-o writes where it is told; a Hush file planned again gets the suffix again and the input stays', () => {
    const dir = workDir();
    copyFixture('box-1t-pla.gcode', dir);
    expect(hush(['box-1t-pla.gcode', '-o', 'night.gcode', '--quiet'], dir)).toEqual({ code: 0, stdout: '', stderr: '' });
    const night = read(join(dir, 'night.gcode'));
    const again = hush(['night.gcode', '--level', 'silent', '--quiet'], dir);
    expect(again.code).toBe(0);
    expect(same(read(join(dir, 'night.gcode')), night)).toBe(true);
    // Planned from the sliced original recorded in the file, so it equals quieting the original at silent.
    const { saved } = library(fixture('box-1t-pla.gcode'), 'box-1t-pla.gcode', { level: 'silent' });
    expect(same(read(join(dir, 'night_hush.gcode')), saved)).toBe(true);
  });

  it('--plate picks one plate of a package and refuses a plate that is not there', () => {
    const dir = workDir();
    copyFixture('quad-4t-pla.gcode.3mf', dir);
    const one = hush(['quad-4t-pla.gcode.3mf', '--plate', '1', '--quiet'], dir);
    expect(one.code).toBe(0);
    const { saved } = library(fixture('quad-4t-pla.gcode.3mf'), 'quad-4t-pla.gcode.3mf', { level: 'night' });
    expect(same(read(join(dir, 'quad-4t-pla_hush.gcode.3mf')), saved)).toBe(true);
    const missing = hush(['quad-4t-pla.gcode.3mf', '--plate', '2'], dir);
    expect(missing.code).toBe(1);
    expect(missing.stderr).toBe('hush: quad-4t-pla.gcode.3mf has no plate 2. It has plate 1.\n');
  });

  it('prints a report with the cost, the finish time, the switch and what stayed above the caps', () => {
    const dir = workDir();
    copyFixture('quad-4t-pla.gcode', dir);
    const run = hush(['quad-4t-pla.gcode', '--quiet-hours', '23:00-06:00', '--start', START], dir);
    expect(run.code).toBe(0);
    const { results } = library(fixture('quad-4t-pla.gcode'), 'quad-4t-pla.gcode', {
      level: 'night',
      quietHours: [{ start: '23:00', end: '06:00' }],
      startAt: Date.parse(START),
    });
    const report = results[0]?.report;
    if (report === undefined || report.switches.length === 0) throw new Error('the case needs a switch to quiet');
    const lines = run.stdout.split('\n');
    expect(lines[0]).toBe('Wrote quad-4t-pla_hush.gcode');
    expect(lines[1]).toBe('Night during quiet hours 23:00-06:00');
    expect(lines.some((line) => /^ {2}Time {7}.+ with Hush, .+ as sliced: .+ longer \(\+[\d.]+ %\)$/.test(line))).toBe(true);
    expect(lines.some((line) => /^ {2}Switches {3}\d\d:\d\d, layer \d+ at [\d.]+ mm: as sliced to Night$/.test(line))).toBe(true);
    expect(lines.some((line) => /^ {2}Peaks {6}speed 200 mm\/s \(was \d[\d,]*\), acceleration 2,500 mm\/s² \(was [\d,]+\), /.test(line))).toBe(true);
    // The same counts from the layers of the library's report, and the settings this sample was not sliced with.
    const [before, after] = report.layers.filter((layer) => layer.level !== 'normal').reduce(([was, now], layer) => [was + layer.sliced.hardStarts, now + layer.hardStarts], [0, 0]) as [number, number];
    expect(lines).toContain(`  Jolts      ${after === 0 ? 'none' : after.toLocaleString('en-US')} (was ${before.toLocaleString('en-US')}): hard starts and stops in the quiet layers`);
    expect(run.stdout).toMatch(/Fewer jolts next time: \d+ % of them are in ".+"\. In the slicer's process settings:\n {4}- Strength, Infill: Internal solid infill pattern, Concentric\./);
    if (report.aboveCaps.length === 0) throw new Error('the case needs moves above the caps');
    expect(lines).toContain('  Still above these limits in quiet layers:');
    for (const item of report.aboveCaps) expect(run.stdout).toContain(`    - ${item.note} `);
    for (const warning of report.warnings) expect(lines).toContain(`  Note: ${warning.message}`);
    expect(lines).toContain('To get the sliced file back: hush undo quad-4t-pla_hush.gcode');
    expect(existsSync(join(dir, 'quad-4t-pla_hush.gcode'))).toBe(true);
  });
});
