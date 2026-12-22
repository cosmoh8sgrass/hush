import { describe, expect, it } from 'vitest';
import { planNight } from './night';

const WINDOW = { from: 240, to: 780 };

describe('planNight', () => {
  it('leaves a print that ends before the quiet hours alone', () => {
    expect(planNight(0, 200, WINDOW, 0.25)).toEqual({ finish: 200, quiet: null });
  });

  it('slows only the part after the quiet hours begin', () => {
    // 100 min of the 300 fall in the window and take 125.
    expect(planNight(40, 300, WINDOW, 0.25)).toEqual({ finish: 365, quiet: { from: 240, to: 365 } });
  });

  it('goes back to the sliced speed when the window ends before the print does', () => {
    // 540 quiet minutes do the work of 432, which leaves 168 of the 600 for the morning.
    expect(planNight(240, 600, WINDOW, 0.25)).toEqual({ finish: 948, quiet: { from: 240, to: 780 } });
  });
});
