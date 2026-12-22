import type { LayerPlan } from '@u1-hush/core';
import { describe, expect, it } from 'vitest';
import { formatClock, formatDay } from './format';
import { levelRuns, placeLabels, windowMinutes, windowOccurrences } from './timeline';

function layer(index: number, level: string, startTime: number, endTime: number): LayerPlan {
  return { index, z: (index + 1) * 0.2, level, startTime, endTime, hardStarts: 0, sliced: { seconds: endTime - startTime, hardStarts: 0 } };
}

describe('levelRuns', () => {
  it('merges consecutive layers at the same level', () => {
    const runs = levelRuns([
      layer(0, 'normal', 400, 500),
      layer(1, 'normal', 500, 580),
      layer(2, 'night', 580, 700),
      layer(3, 'night', 700, 810),
      layer(4, 'normal', 810, 900),
    ]);
    expect(runs).toEqual([
      { level: 'normal', start: 400, end: 580, firstLayer: 0, lastLayer: 1 },
      { level: 'night', start: 580, end: 810, firstLayer: 2, lastLayer: 3 },
      { level: 'normal', start: 810, end: 900, firstLayer: 4, lastLayer: 4 },
    ]);
  });

  it('returns nothing for an empty plan', () => {
    expect(levelRuns([])).toEqual([]);
  });
});

describe('windowOccurrences', () => {
  const IST = 330;
  // 18:00 IST on 21 Dec to 09:00 IST on 22 Dec
  const from = Date.UTC(2026, 11, 21, 12, 30);
  const to = Date.UTC(2026, 11, 22, 3, 30);

  it('places a window that wraps midnight on the right days', () => {
    const found = windowOccurrences([{ start: '22:00', end: '07:00' }], from, to, IST);
    expect(found).toHaveLength(1);
    const only = found[0];
    expect(only && `${formatDay(only.start, IST)} ${formatClock(only.start, IST)}`).toBe('Mon 21 Dec 22:00');
    expect(only && `${formatDay(only.end, IST)} ${formatClock(only.end, IST)}`).toBe('Tue 22 Dec 07:00');
  });

  it('finds a window that began before the span and is still running', () => {
    const lateStart = Date.UTC(2026, 11, 21, 19, 30); // 01:00 IST on 22 Dec
    const found = windowOccurrences([{ start: '22:00', end: '07:00' }], lateStart, to, IST);
    expect(found).toHaveLength(1);
    expect(found[0] && found[0].start).toBeLessThan(lateStart);
  });

  it('repeats daily across a long print and keeps several windows in order', () => {
    const found = windowOccurrences(
      [
        { start: '22:00', end: '07:00' },
        { start: '13:00', end: '14:30' },
      ],
      from,
      from + 2 * 86_400_000,
      IST,
    );
    expect(found.map((o) => formatClock(o.start, IST))).toEqual(['22:00', '13:00', '22:00', '13:00']);
    expect(found.every((o, i) => i === 0 || o.start >= (found[i - 1]?.start ?? 0))).toBe(true);
  });

  it('leaves out windows that do not touch the span', () => {
    expect(windowOccurrences([{ start: '10:00', end: '11:00' }], from, to, IST)).toEqual([]);
  });

  it('ignores a window with an unreadable time', () => {
    expect(windowOccurrences([{ start: 'late', end: '07:00' }], from, to, IST)).toEqual([]);
  });
});

describe('windowMinutes', () => {
  it('measures plain and wrapping windows', () => {
    expect(windowMinutes({ start: '13:00', end: '14:30' })).toBe(90);
    expect(windowMinutes({ start: '22:00', end: '07:00' })).toBe(540);
  });

  it('reads equal start and end as a full day', () => {
    expect(windowMinutes({ start: '08:00', end: '08:00' })).toBe(1440);
  });
});

describe('placeLabels', () => {
  it('centres labels and keeps them inside the axis', () => {
    const placed = placeLabels(
      [
        { item: 'a', anchor: 10, width: 60 },
        { item: 'b', anchor: 290, width: 60 },
      ],
      300,
      1,
    );
    expect(placed).toEqual([
      { item: 'a', x: 0, row: 0 },
      { item: 'b', x: 240, row: 0 },
    ]);
  });

  it('uses a second row before dropping a label', () => {
    const items = [
      { item: 'a', anchor: 100, width: 80 },
      { item: 'b', anchor: 120, width: 80 },
      { item: 'c', anchor: 140, width: 80 },
    ];
    expect(placeLabels(items, 300, 2).map((p) => [p.item, p.row])).toEqual([
      ['a', 0],
      ['b', 1],
    ]);
  });

  it('never lets two labels on a row overlap', () => {
    const items = Array.from({ length: 30 }, (_, i) => ({ item: i, anchor: i * 11, width: 48 }));
    const placed = placeLabels(items, 330, 2);
    for (const row of [0, 1]) {
      const boxes = placed.filter((p) => p.row === row);
      for (let i = 1; i < boxes.length; i += 1) {
        const previous = boxes[i - 1];
        const current = boxes[i];
        expect(previous && current && current.x >= previous.x + 48 + 8).toBe(true);
      }
    }
  });
});
