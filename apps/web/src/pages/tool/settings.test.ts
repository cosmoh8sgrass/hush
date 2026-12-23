import { describe, expect, it } from 'vitest';
import { toDateTimeInputValue } from '../../lib/format';
import { parseHash } from '../../lib/route';
import { defaultForm, type FormState } from './form';
import { commandFor, isDefault, readSettings, saveSettings, settingsLink } from './settings';

const NOW = new Date(2026, 11, 22, 21, 30).getTime();
const form = (more: Partial<FormState>): FormState => ({ ...defaultForm(), ...more });

const NIGHTS: Array<[string, FormState]> = [
  ['a level', form({ level: 'silent' })],
  ['quiet hours with a level each', form({ when: 'hours', windows: [{ start: '19:00', end: '22:00', level: 'evening' }, { start: '22:00', end: '07:00' }], lightOff: true })],
  ['other hours at the weekend', form({ when: 'hours', windows: [{ start: '22:00', end: '07:00' }], otherDays: { days: [4, 5], windows: [{ start: '23:00', end: '09:00', level: 'silent' }] } })],
  ['no quiet hours on some days', form({ when: 'hours', windows: [{ start: '22:00', end: '07:00' }], otherDays: { days: [1, 6], windows: [] } })],
  ['own limits', form({ level: 'own', own: { base: 'evening', changes: { travelSpeed: 180, accel: null, auxFanMax: 0.35, coverFanMax: 0, avoidSpeeds: [{ from: 120, to: 180 }, { from: 280, to: 320 }] } } })],
  ['own limits kept for later', form({ level: 'night', own: { base: 'silent', changes: { printSpeed: 90 } } })],
  ['a time budget and every switch', form({ timeLimit: 'addAtMost', addAtMost: 45, protectSurface: true, limitAuxFan: false, limitCoverFan: false })],
  ['a finish time', form({ timeLimit: 'finishBy', finishByValue: '2026-12-23T07:00' })],
];

describe('settings', () => {
  it.each(NIGHTS)('come back from a link: %s', (_, night) => {
    const link = settingsLink('https://hush.example/app/?x=1#/how', night);
    expect(link.startsWith('https://hush.example/app/?x=1#/quiet?')).toBe(true);
    const route = parseHash(link.slice(link.indexOf('#')));
    expect(route.path).toBe('/quiet');
    expect(readSettings(route.query, NOW)).toEqual(night);
  });

  it('make a link a person can read', () => {
    expect(settingsLink('https://hush.example/', (NIGHTS[1] as [string, FormState])[1])).toBe('https://hush.example/#/quiet?level=night&quiet-hours=19:00-22:00=evening,22:00-07:00&light=off');
  });

  it('leave out what belongs to one print', () => {
    const night = form({ level: 'silent', startMode: 'at', startValue: '2026-12-22T23:00', abTest: true });
    expect(saveSettings(night)).toEqual({ level: 'silent' });
  });

  it('keep the clock time to be done by, not the day', () => {
    const night = form({ timeLimit: 'finishBy', finishByValue: '2026-12-20T07:00' });
    expect(readSettings(saveSettings(night), NOW)?.finishByValue).toBe('2026-12-23T07:00');
    const noon = new Date(2026, 11, 22, 5, 0).getTime();
    expect(readSettings(saveSettings(night), noon)?.finishByValue).toBe(toDateTimeInputValue(new Date(2026, 11, 22, 7, 0).getTime()));
  });

  it('read hours that only some days have as no hours on the others', () => {
    expect(readSettings({ 'quiet-hours': 'fri-sat 23:00-09:00' }, NOW)).toEqual(form({ when: 'hours', windows: [{ start: '23:00', end: '09:00' }], otherDays: { days: [0, 1, 2, 3, 6], windows: [] } }));
  });

  it('take no harm from a broken link', () => {
    for (const saved of [{}, { level: 'loud' }, { 'quiet-hours': '25:00-07:00' }, { 'quiet-hours': 'x' }, { 'quiet-hours': '00:00-24:00' }, { 'quiet-hours': '22:00-07:00 fri 23:00-08:00 sat 23:00-09:00' }, { 'add-at-most': '-3' }, { 'finish-by': '7' }, { plan: 'abc' }] as Array<Record<string, string>>) {
      expect(readSettings(saved, NOW)).toBeNull();
    }
    const half = readSettings({ level: 'silent', 'quiet-hours': '22:00-22:00', own: 'night', travel: '1e99', accel: '', 'aux-fan': '400' }, NOW);
    expect(half).toEqual(form({ level: 'silent' }));
  });

  it('are a command too', () => {
    const [, hours, weekend, , own] = NIGHTS.map(([, night]) => night) as [FormState, FormState, FormState, FormState, FormState];
    expect(commandFor(weekend, 'a.gcode')).toBe('hush a.gcode --level night --quiet-hours "22:00-07:00 fri-sat 23:00-09:00=silent"');
    expect(commandFor(defaultForm(), 'benchy.gcode')).toBe('hush benchy.gcode --level night');
    expect(commandFor(hours, 'Dragon v2.gcode.3mf')).toBe('hush "Dragon v2.gcode.3mf" --level night --quiet-hours "19:00-22:00=evening,22:00-07:00" --light-off');
    expect(commandFor(own, 'a.gcode')).toBe('hush a.gcode --level evening --travel 180 --accel sliced --aux-fan 35 --cover-fan 0 --avoid "120-180,280-320"');
    expect(commandFor(form({ timeLimit: 'addAtMost', addAtMost: 45, limitAuxFan: false, protectSurface: false }), 'a.gcode')).toBe('hush a.gcode --level night --add-at-most 45m --no-protect-surface --keep-aux-fan');
    expect(commandFor(form({ level: 'silent', abTest: true, abAll: true }), 'a.gcode')).toBe('hush a.gcode --ab-levels');
  });

  it('put no name into a command that a terminal would run a part of', () => {
    for (const name of ['a$(calc).gcode', 'a`calc`.gcode', 'a" & calc & ".gcode', 'a\u201d; calc; \u201c.gcode', 'a!!.gcode', '%TEMP%.gcode', 'a\ncalc\n.gcode', 'a\u009b.gcode']) {
      expect(commandFor(defaultForm(), name)).toBe('hush your-print.gcode --level night');
      expect(commandFor(defaultForm(), `${name}.3mf`)).toBe('hush your-print.gcode.3mf --level night');
    }
    expect(commandFor(defaultForm(), "Tom's lid & box, 2x.gcode")).toBe('hush "Tom\'s lid & box, 2x.gcode" --level night');
  });

  it('know when nothing was changed', () => {
    expect(isDefault(defaultForm())).toBe(true);
    expect(isDefault(form({ startMode: 'at', startValue: '2026-12-22T23:00' }))).toBe(true);
    expect(isDefault(form({ lightOff: true }))).toBe(false);
  });
});
