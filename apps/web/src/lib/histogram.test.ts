import { describe, expect, it } from 'vitest';
import { bandPosition, maxValue, mergeBands, seriesTotal, toBands, trimEmptyTail } from './histogram';

const EDGES = [25, 50, 75, 100, 125, 150];

describe('toBands', () => {
  it('pairs each bin with the edge below it', () => {
    const bands = toBands([500, 1000, 2000], [[1, 2, 3]]);
    expect(bands).toEqual([
      { lower: 0, upper: 500, values: [1] },
      { lower: 500, upper: 1000, values: [2] },
      { lower: 1000, upper: 2000, values: [3] },
    ]);
  });

  it('keeps one overflow value above the last edge', () => {
    const bands = toBands([500, 1000], [[1, 2, 7]]);
    expect(bands).toHaveLength(3);
    expect(bands[2]).toEqual({ lower: 1000, upper: null, values: [7] });
  });

  it('treats missing, negative and non-finite values as zero', () => {
    const bands = toBands([10, 20, 30], [[1], [Number.NaN, -4, 2]]);
    expect(bands.map((b) => b.values)).toEqual([
      [1, 0],
      [0, 0],
      [0, 2],
    ]);
  });
});

describe('mergeBands', () => {
  const bands = toBands(EDGES, [
    [1, 2, 3, 4, 5, 6],
    [6, 5, 4, 3, 2, 1],
  ]);

  it('returns the bands unchanged when they already fit', () => {
    expect(mergeBands(bands, 6)).toEqual(bands);
  });

  it('merges neighbours and keeps the outer edges', () => {
    const merged = mergeBands(bands, 3);
    expect(merged.map((b) => [b.lower, b.upper])).toEqual([
      [0, 50],
      [50, 100],
      [100, 150],
    ]);
    expect(merged.map((b) => b.values)).toEqual([
      [3, 11],
      [7, 7],
      [11, 3],
    ]);
  });

  it('preserves the total of every series', () => {
    for (const limit of [1, 2, 3, 4, 5]) {
      const merged = mergeBands(bands, limit);
      expect(merged.length).toBeLessThanOrEqual(limit);
      expect(seriesTotal(merged, 0)).toBe(21);
      expect(seriesTotal(merged, 1)).toBe(21);
    }
  });

  it('lets the last band be narrower when the count does not divide', () => {
    const merged = mergeBands(bands, 4);
    expect(merged.map((b) => [b.lower, b.upper])).toEqual([
      [0, 50],
      [50, 100],
      [100, 150],
    ]);
    const five = mergeBands(toBands([10, 20, 30, 40, 50], [[1, 1, 1, 1, 1]]), 3);
    expect(five.map((b) => [b.lower, b.upper, b.values[0]])).toEqual([
      [0, 20, 2],
      [20, 40, 2],
      [40, 50, 1],
    ]);
  });

  it('ends its bands at round numbers', () => {
    const tens = toBands(Array.from({ length: 50 }, (_, i) => (i + 1) * 10), [Array<number>(50).fill(1)]);
    // Seventeen bands would fit; 30 and 40 mm/s wide ones are hard to read.
    expect(mergeBands(tens, 17).map((b) => b.upper)).toEqual([50, 100, 150, 200, 250, 300, 350, 400, 450, 500]);
  });

  it('keeps a stretch of its own in one band, apart from its neighbours', () => {
    const tens = toBands(Array.from({ length: 25 }, (_, i) => (i + 1) * 10), [Array.from({ length: 25 }, (_, i) => (i === 11 ? 100 : 1))]);
    const merged = mergeBands(tens, 9, [{ from: 120, to: 180 }]);
    expect(merged.map((b) => [b.lower, b.upper, b.values[0]])).toEqual([[0, 50, 5], [50, 100, 5], [100, 120, 101], [120, 180, 6], [180, 200, 2], [200, 250, 5]]);
  });

  it('carries an open-ended band through a merge', () => {
    const open = toBands([10, 20, 30], [[1, 1, 1, 5]]);
    const merged = mergeBands(open, 2);
    expect(merged[1]).toEqual({ lower: 20, upper: null, values: [6] });
  });
});

describe('trimEmptyTail', () => {
  const bands = toBands(EDGES, [
    [4, 3, 2, 0, 0, 0],
    [5, 5, 0, 0, 0, 0],
  ]);

  it('drops bands that are empty in every series', () => {
    expect(trimEmptyTail(bands)).toHaveLength(3);
  });

  it('keeps empty bands below the value that must stay visible', () => {
    expect(trimEmptyTail(bands, 110)).toHaveLength(5);
  });

  it('never returns nothing', () => {
    expect(trimEmptyTail(toBands(EDGES, [[0, 0, 0, 0, 0, 0]]))).toHaveLength(1);
  });
});

describe('bandPosition', () => {
  const uneven = toBands([500, 1000, 2000, 3000, 5000], [[1, 1, 1, 1, 1]]);

  it('interpolates inside the band that holds the value', () => {
    expect(bandPosition(uneven, 250)).toBe(0.5);
    expect(bandPosition(uneven, 2500)).toBe(3.5);
    expect(bandPosition(uneven, 5000)).toBe(5);
  });

  it('puts a value on a shared edge at the boundary', () => {
    expect(bandPosition(uneven, 1000)).toBe(2);
  });

  it('clamps a value above every band to the end of the axis', () => {
    expect(bandPosition(uneven, 9000)).toBe(5);
  });

  it('centres a value in an open-ended band', () => {
    const open = toBands([10, 20], [[1, 1, 1]]);
    expect(bandPosition(open, 500)).toBe(2.5);
  });
});

describe('maxValue', () => {
  it('finds the tallest bar across all series', () => {
    expect(maxValue(toBands([1, 2], [[3, 9], [12, 1]]))).toBe(12);
  });
});
