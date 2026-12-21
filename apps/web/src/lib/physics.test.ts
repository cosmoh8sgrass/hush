import { describe, expect, it } from 'vitest';
import { formatKiloHertzRange, formatShare, fullStepRate } from './physics';

// The same numbers are written out by hand in docs/WHY-QUIETER.md and README.md.
describe('fullStepRate', () => {
  it('gives 2,500 full steps per second at the stock 500 mm/s, and √2 times that on a diagonal', () => {
    const [axis, diagonal] = fullStepRate(500);
    expect(axis).toBe(2500);
    expect(diagonal).toBeCloseTo(3535.53, 2);
  });

  it('formats the stock and Night travel speeds as the doc does', () => {
    expect(formatKiloHertzRange(fullStepRate(500))).toBe('2.5–3.5');
    expect(formatKiloHertzRange(fullStepRate(200))).toBe('1.0–1.4');
    expect(formatKiloHertzRange(fullStepRate(120))).toBe('0.60–0.85');
  });
});

describe('formatShare', () => {
  it('writes force and corner ratios as the doc does', () => {
    expect(formatShare(10000, 10000)).toBe('1');
    expect(formatShare(2500, 10000)).toBe('0.25');
    expect(formatShare(1200, 10000)).toBe('0.12');
    expect(formatShare(5, 8)).toBe('0.63');
    expect(formatShare(200, 500)).toBe('0.4');
  });
});
