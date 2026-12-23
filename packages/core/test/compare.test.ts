import { indexGcode } from '@u1-hush/sim';
import { describe, expect, it } from 'vitest';
import { calmerPrint, comparedNotes, comparedRows, hush, openPrintFile, profileOf, settingsThatDiffer, type Profile } from '../src/index.js';
import { fixture } from './files.js';

const names = ['one', 'two'] as const;
const SPEEDS = [100, 200, 300];

/** An hour long, with a jolt a second. */
const plain: Profile = {
  ...{ time: 3600, printTime: 2400, travelTime: 600, toolChangeTime: 0, waitTime: 600, layers: 100, height: 20, layerHeight: 0.2, toolChanges: 0, isU1: true, complete: true, wait: null, filament: 40 },
  ...{ topPrint: 200, topTravel: 500, topFirmware: 0, topAccel: 10000, topFirmwareAccel: 0, topZAccel: 500, hardStarts: 3600, joltsBy: { infill: 3600 }, bedHops: 1000, fastTime: 300, above: [], partFan: 0.5, auxFan: 0 },
};
const words = (a: Partial<Profile>, b: Partial<Profile>): string | null => calmerPrint(names, [{ ...plain, ...a }, { ...plain, ...b }])?.words ?? null;

describe('which print is the calmer one', () => {
  const box = fixture('box-1t-pla.gcode');
  const quieter = openPrintFile(fixture('box-1t-pla-quieter.gcode.3mf', 'settings'), 'box').plates[0]!.gcode;
  const [sliced, again] = [profileOf(box, SPEEDS), profileOf(quieter, SPEEDS)];

  it('one box sliced twice: the settings of the guide win, and cost no time', () => {
    const found = calmerPrint(['box', 'quieter'], [sliced, again]);
    expect(found).toEqual({ calmer: 1, words: 'quieter is the calmer print: 35 % fewer jolts and 12 % fewer hops of the bed, in about the same time.' });
    expect(comparedNotes(names, [sliced, again])).toEqual([]);
    const solid = comparedRows([sliced, again]).find(({ label }) => label === 'internal solid infill');
    expect(solid).toEqual({ id: 'jolts/solid-infill', label: 'internal solid infill', part: true, values: [3011, 2185], texts: ['3,011', '2,185'], difference: '-826 (-27 %)' });
    expect(settingsThatDiffer(indexGcode(box).meta.config, indexGcode(quieter).meta.config)).toEqual([
      { name: 'Infill combination', values: ['0', '1'] },
      { name: 'Internal solid infill pattern', values: ['monotonicline', 'concentric'] },
    ]);
  });

  it('a print and its quiet file, whichever comes first', () => {
    const quiet = profileOf(hush(box, { level: 'night', startAt: 0, utcOffsetMinutes: 0 }).output, SPEEDS);
    const saidOf = (first: Profile, second: Profile): string | undefined => calmerPrint(names, [first, second])?.words;
    expect(saidOf(sliced, quiet)).toMatch(/^two is the calmer print: no jolts instead of 6,841 and no time above 200 mm\/s instead of 1 min, for \d+ min more\.$/);
    expect(saidOf(quiet, sliced)).toBe(saidOf(sliced, quiet)?.replace('two', 'one'));
  });

  it('says nothing of a difference nobody would choose by', () => {
    expect(words({}, {})).toBeNull();
    // Nine in a hundred, and ten jolts in an hour.
    expect(words({}, { hardStarts: 3280 })).toBeNull();
    expect(words({ hardStarts: 10 }, { hardStarts: 0 })).toBeNull();
    expect(words({ fastTime: 60 }, { fastTime: 0 })).toBeNull();
    expect(words({}, { hardStarts: 3200 })).toBe('two is the calmer print: 11 % fewer jolts, in about the same time.');
  });

  it('names what the calmer one costs in time and filament', () => {
    expect(words({}, { hardStarts: 1800, time: 4200, filament: 43 })).toBe('two is the calmer print: 50 % fewer jolts, for 10 min more and 3 g more filament.');
    expect(words({ hardStarts: 1800, time: 3000, filament: 35 }, {})).toBe('one is the calmer print: 50 % fewer jolts, and it is 10 min shorter, with 5 g less filament.');
    expect(words({}, { hardStarts: 1800, filament: null, toolChanges: 0 })).toBe('two is the calmer print: 50 % fewer jolts, in about the same time.');
  });

  it('does not weigh hops against jolts', () => {
    expect(calmerPrint(names, [{ ...plain, bedHops: 100 }, { ...plain, hardStarts: 1800 }])).toEqual({
      calmer: null,
      words: 'Neither is calmer in every way: one has 90 % fewer hops of the bed, two has 50 % fewer jolts.',
    });
  });

  it('warns when the calmer print is the shorter one and jolts more often', () => {
    const [note, ...others] = comparedNotes(names, [plain, { ...plain, time: 600, hardStarts: 1200 }]);
    expect(note).toBe('Minute by minute two jolts more often: 120 times a minute, one 60.');
    expect(others).toEqual([]);
  });

  it('says what is not in the figures', () => {
    expect(comparedNotes(names, [{ ...plain, wait: 7200 }, { ...plain, complete: false }])).toEqual([
      'one waits 2 h before it begins. That is not counted here.',
      'two breaks off before the end of its print, so its figures are too low. Export it again.',
    ]);
  });

  it('takes no file without a print for the calmer one', () => {
    const nothing = profileOf(new TextEncoder().encode('G28\nG1 X10 F600\n'), SPEEDS);
    expect(calmerPrint(names, [plain, nothing])).toBeNull();
    expect(comparedNotes(names, [plain, nothing])).toContain('two prints nothing, so there is nothing to compare it by.');
  });

  it('tells another layer height from another model', () => {
    expect(comparedNotes(names, [plain, { ...plain, layers: 72, layerHeight: 0.28, height: 20.13 }])).toEqual([]);
    expect(comparedNotes(names, [plain, { ...plain, height: 12, isU1: false }])).toEqual([
      'The two are not equally high (20 and 12 mm), so this is not one model sliced two ways.',
      'two was not sliced for a Snapmaker U1. Its numbers are what a U1 would make of it.',
    ]);
  });
});

describe('the settings two files do not share', () => {
  it('are those both of them know, without names, colours and programs', () => {
    const a = { wall_loops: '2', brim_width: '5', filament_colour: '#FFFFFF', machine_start_gcode: 'G28', only_here: '1', z_hop: '0.4,0.4', travel_speed: '500' };
    const b = { wall_loops: '3', brim_width: '5', filament_colour: '#161616', machine_start_gcode: 'G29', z_hop: '0.4', travel_speed: '200,300' };
    expect(settingsThatDiffer(a, b)).toEqual([
      { name: 'Wall loops', values: ['2', '3'] },
      { name: 'Travel speed', values: ['500', '200, 300'] },
    ]);
  });
});
