import { describe, expect, it } from 'vitest';
import { parseSchedule } from '@u1-hush/printer';
import type { NightPrint, Nights } from '@u1-hush/printer';
import { exampleFrom, nightsText } from '../src/commands/nights.js';
import { parseQuietHours } from '../src/time.js';
import { fixture, hush, library } from './run.js';

const at = (text: string): number => new Date(text).getTime();
const print = (path: string, start: string, hours: number, quiet: NightPrint['quiet'], more: Partial<NightPrint> = {}): NightPrint => ({
  path,
  name: path.replace(/^.*\//, ''),
  start: at(start),
  end: at(start) + hours * 3_600_000,
  status: 'completed',
  nightSeconds: hours * 3600,
  quiet,
  there: true,
  ...more,
});
const NIGHTS: Nights = {
  since: at('2026-11-23T12:00'),
  until: at('2026-12-23T12:00'),
  hours: parseSchedule('22:00-07:00'),
  ofPrinter: false,
  setSince: at('2026-12-20T18:05'),
  prints: [
    print('gnome.gcode', '2026-12-21T22:10', 3, 'hours'),
    print('lamps/shade_hush.gcode', '2026-12-19T23:00', 2.5, 'file'),
    print('box.gcode', '2026-12-10T23:30', 1, 'unknown', { status: 'cancelled' }),
    print('vase.gcode', '2026-12-02T22:00', 4, 'unknown'),
  ],
  others: 9,
  brief: 1,
  cut: 0,
  recordFrom: null,
  clockAhead: 0,
};
const text = (nights: Partial<Nights>, more = {}): string => nightsText({ ...NIGHTS, ...nights }, { printer: 'bedroom', days: 30, all: false, example: null, ...more }).join('\n');

describe('hush nights', () => {
  it('counts each kind with its hours, and says what the record cannot tell', () => {
    expect(text({}).split('\n')).toEqual([
      'Quiet hours: every day 22:00 to 07:00 night',
      '4 prints ran in them in the last 30 days, for 10 h 30 min of quiet hours. 9 prints ran only at other times. 1 print spent less than a minute in them, and is left out.',
      '',
      'Quiet file from Hush       1 print, 2 h 30 min',
      'Night hours were set       1 print, 3 h, since Sun 20 Dec 18:05',
      'Nothing says it was quiet  2 prints, 5 h',
      '',
      'The printer does not record whether quiet mode was on. So a print you switched by hand is not told apart here, nor a night on which you switched it off.',
      '',
      'Started           In quiet hours  Quiet?                Print',
      'Mon 21 Dec 22:10             3 h  night hours were set  gnome.gcode',
      'Sat 19 Dec 23:00      2 h 30 min  a file from Hush      lamps/shade_hush.gcode',
      'Thu 10 Dec 23:30             1 h  nothing says so       box.gcode (cancelled)',
      'Wed 2 Dec 22:00              4 h  nothing says so       vase.gcode',
      '',
      'Tonight: nothing makes the printer quiet by itself. With these hours on it, those 2 prints would have run quiet: hush night 22:00-07:00=night --printer bedroom',
    ]);
  });

  it('says it when the record is short or its clock is wrong, because then the numbers are', () => {
    expect(text({ recordFrom: at('2026-12-01T09:00') })).toContain("\nThe printer's record begins on 1 Dec.\n");
    expect(text({ clockAhead: -180 })).toContain("the printer's clock is 3 h behind this computer's now");
    expect(text({ cut: 2 })).toContain('\n2 prints were cut off, as by a power cut. The record does not say when, so they are in none of these numbers.\n');
    expect(text({ clockAhead: 5 })).not.toContain('clock');
    expect(text({ prints: [], others: 0, brief: 0 })).toContain('No print ran in them in the last 30 days. The printer has no other prints from that time either.');
    expect(text({ ofPrinter: true })).toContain('Tonight: the printer goes quiet by itself in these hours');
  });

  it('the example is what hush makes of that print at the time it started', () => {
    const name = 'box-1t-pla.gcode';
    const windows = parseQuietHours('22:00-07:00');
    const print = { path: `boxes/${name}`, name, start: at('2026-12-10T23:30') };
    const { report } = library(fixture(name), name, { level: 'night', quietHours: windows, startAt: print.start }).results[0]!;
    expect(report.after.time).toBeGreaterThan(report.before.time);
    expect(exampleFrom(fixture(name), print, windows)).toEqual({ path: print.path, before: report.before.time, after: report.after.time, done: print.start + report.after.time * 1000 });
    expect(exampleFrom(new TextEncoder().encode('hello'), print, windows)).toBeNull();
  });

  it('refuses what it does not know, before it asks a printer', () => {
    const run = (...args: string[]) => hush(['nights', '--printer', '127.0.0.1:1', ...args]);
    expect(run('22:00-07:00')).toMatchObject({ code: 2, stderr: expect.stringContaining('hush night 22:00-07:00') as string });
    expect(run('--days', 'many').code).toBe(2);
    expect(run('--quiet-hours', '22-7').code).toBe(2);
  });
});
