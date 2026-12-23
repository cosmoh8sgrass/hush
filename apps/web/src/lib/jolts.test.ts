import { joltsOf } from '@u1-hush/core';
import type { LayerPlan } from '@u1-hush/core';
import { describe, expect, it } from 'vitest';
import { joltColumns, joltSentence } from './jolts';

function layer(index: number, level: string, startTime: number, endTime: number, before: number, after: number): LayerPlan {
  return { index, z: (index + 1) * 0.2, level, startTime, endTime, hardStarts: after, sliced: { seconds: 30, hardStarts: before } };
}

const LAYERS = [
  layer(0, 'normal', 100, 130, 50, 50),
  layer(1, 'normal', 130, 160, 70, 70),
  layer(2, 'night', 160, 220, 100, 0),
  layer(3, 'night', 220, 280, 200, 4),
  layer(4, 'night', 280, 340, 60, 2),
];

describe('joltsOf', () => {
  it('counts the quiet layers only', () => {
    expect(joltsOf({ layers: LAYERS })).toEqual({ before: 360, after: 6 });
  });
});

describe('joltSentence', () => {
  it('says how many are left, and does not claim a gain that is not there', () => {
    expect(joltSentence({ before: 6841, after: 12 })).toBe('6,841 jolts become 12.');
    expect(joltSentence({ before: 6841, after: 0 })).toBe('6,841 jolts become none.');
    expect(joltSentence({ before: 40, after: 40 })).toBe('40 jolts, as many as sliced.');
    expect(joltSentence({ before: 0, after: 0 })).toBeNull();
  });
});

describe('joltColumns', () => {
  it('gives jolts a minute of each file’s own time', () => {
    const columns = joltColumns(LAYERS, 1);
    expect(columns).toHaveLength(5);
    // Sliced it took 30 s, quiet it takes 60 s.
    expect(columns[3]).toMatchObject({ quiet: true, firstLayer: 3, lastLayer: 3, before: 400, after: 4 });
  });

  it('joins short layers, but never across a change of level', () => {
    const columns = joltColumns(LAYERS, 100);
    expect(columns.map(({ level, firstLayer, lastLayer }) => [level, firstLayer, lastLayer])).toEqual([
      ['normal', 0, 1],
      ['night', 2, 3],
      ['night', 4, 4],
    ]);
    expect(columns[1]).toMatchObject({ start: 160, end: 280, before: 300, after: 2 });
  });
});
