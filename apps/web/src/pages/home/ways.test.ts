import { parseSchedule } from '@u1-hush/printer';
import { describe, expect, it } from 'vitest';
import { HELP } from '../../../../../packages/cli/src/help';
import { commandFor, wayFor, type Way, type Wishes } from './ways';

const ALL: Wishes[] = (['once', 'nights', 'always'] as const).flatMap((often) =>
  [true, false].flatMap((onPrinter) => (['snapmaker', 'orca', 'other'] as const).map((slicer) => ({ often, onPrinter, slicer }))),
);

describe('the way for an owner', () => {
  it('keeps to what the owner said', () => {
    for (const wishes of ALL) {
      const way = wayFor(wishes);
      if (!wishes.onPrinter) expect(way).not.toBe('printer');
      if (way === 'relay') expect(wishes.slicer).toBe('orca');
      if (way === 'presets') expect(wishes).toMatchObject({ slicer: 'snapmaker', often: 'always' });
    }
  });

  it('can be each of them', () => {
    expect(new Set(ALL.map(wayFor))).toEqual(new Set<Way>(['page', 'printer', 'watch', 'relay', 'presets']));
  });
});

it('gives commands that are in the help of the command line', () => {
  for (const wishes of ALL) {
    const line = commandFor(wayFor(wishes), wishes.often);
    if (line === null) continue;
    const hours = /\d\d:\d\d-\d\d:\d\d/.exec(line)?.[0];
    if (hours !== undefined) expect(parseSchedule(hours)).toHaveLength(1);
    expect(hours !== undefined).toBe(line.startsWith('hush night') || wishes.often === 'nights');
    const plain = line.replace(' --quiet-hours 22:00-07:00', '').replace('00:00-24:00', '22:00-07:00').replace('192.168.1.42', '<address>').replace('watch prints', 'watch <folder>');
    expect(HELP).toContain(plain);
  }
  expect(HELP).toContain('--quiet-hours 22:00-07:00');
});
