import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { LIMIT_RANGES, NO_SETTINGS, ownProblem, samePack, settingsIn, withEdits, withSettings, type HushSettings } from '../src/index.js';

const PACK = readFileSync(new URL('../../../firmware/hush.cfg', import.meta.url), 'utf8');

const MINE: HushSettings = {
  hours: '22:00-07:00=own',
  clockOffset: -330,
  own: { base: 'evening', velocity: 250, accel: 3000, cover_fan: 0 },
  lightOff: true,
};

it('writes the settings into hush.cfg as the macros read them, and reads them back', () => {
  expect(settingsIn(PACK)).toEqual(NO_SETTINGS);
  const cfg = withSettings(PACK, MINE);
  expect(cfg).toContain("\nvariable_own: {'base': 'evening', 'velocity': 250, 'accel': 3000, 'cover_fan': 0}\n");
  expect(cfg).toContain('\nvariable_light_off: True\n');
  expect(settingsIn(cfg)).toEqual(MINE);
  expect(withSettings(cfg, NO_SETTINGS)).toBe(PACK);
});

it('takes a file for the same version when only settings differ, however the owner laid them out', () => {
  const byHand = PACK.replace('variable_own: {}', "variable_own: {\n    'velocity': 250,\n    'accel': 3000.5}").replaceAll('\n', '\r\n');
  expect(settingsIn(byHand)?.own).toEqual({ base: 'night', velocity: 250, accel: 3000.5 });
  expect(samePack(byHand, PACK)).toBe(true);
  expect(samePack(byHand.replace('variable_min_velocity: 170', 'variable_min_velocity: 100'), PACK)).toBe(false);
  // A version without one of the settings has to be replaced as a whole.
  expect(samePack(PACK.replace(/^variable_light_off:.*\n/m, ''), PACK)).toBe(false);
});

it('carries over what the owner edited by hand, from an older version too', () => {
  expect(withEdits(PACK, PACK)).toBe(PACK);
  // The table of levels of 0.2.0, which had no fan of the top cover, is not an edit.
  const older = PACK.replace(/, 'cover_fan': \d+/g, '').replace(/^variable_min_z?_?accel:.*\n/gm, '');
  expect(older).not.toBe(PACK);
  expect(withEdits(PACK, older)).toBe(PACK);
  const byHand = older.replace('variable_keep: False', 'variable_keep: True').replace("variable_default_level: 'night'", "variable_default_level: 'silent'").replaceAll('\n', '\r\n');
  expect(withEdits(PACK, byHand)).toBe(PACK.replace('variable_keep: False', 'variable_keep: True').replace("variable_default_level: 'night'", "variable_default_level: 'silent'"));
  const slower = withEdits(PACK, older.replace("'velocity': 200", "'velocity': 180"));
  expect(slower).toContain("    'night':   {'velocity': 180, 'accel': 2500,");
  expect(slower.split('\n')).toHaveLength(PACK.split('\n').length);
});

it('takes no number below what the macros would raise it to', () => {
  const floor = (name: string): number => Number(new RegExp(`^variable_${name}: (\\d+)$`, 'm').exec(PACK)?.[1]);
  expect(LIMIT_RANGES.velocity.min).toBe(floor('min_velocity'));
  expect(LIMIT_RANGES.accel.min).toBe(floor('min_accel'));
  expect(LIMIT_RANGES.z_velocity.min).toBe(floor('min_z_velocity'));
  expect(LIMIT_RANGES.z_accel.min).toBe(floor('min_z_accel'));
  expect(ownProblem({ base: 'night', velocity: 120 })).toBe('The top speed goes from 170 to 500 mm/s.');
  expect(ownProblem({ base: 'night' })).toMatch(/at least one/);
  expect(ownProblem({ base: 'night', velocity: 170 })).toBeNull();
});
