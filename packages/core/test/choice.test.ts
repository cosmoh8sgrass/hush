import { describe, expect, it } from 'vitest';
import { DeadlineSearch } from '../src/choice.js';
import { LEVELS } from '../src/levels.js';

describe('the search for limits that keep to a time', () => {
  it('does not creep in a print that was sliced slowly, where the loosest limits take next to no time', () => {
    // A plate of 15 large layers, two hours as sliced. At Night it takes 25 minutes longer. Between that and the
    // printer's own limits the time falls off as it did when such a print was simulated.
    const sliced = { lead: 0, normal: Array.from({ length: 15 }, () => 480), tail: 0 };
    const night = { quiet: sliced.normal.map((seconds) => seconds + 100), quietTail: 0 };
    const simulated = (position: number): number => 7200 + 1500 * ((3 - position) / 2) ** 3.24;

    for (const allowed of [60, 120, 300, 900]) {
      const search = new DeadlineSearch(
        sliced,
        [night],
        { policies: [LEVELS.night], windows: [] },
        { abTest: false, startAt: 0, utcOffsetMinutes: 0, marginMinutes: 0 },
        simulated(1),
        7200 + allowed,
        0,
      );
      let most = 0;
      // As many tries as the engine has.
      for (let tries = 0; tries < 5; tries++) {
        const { position } = search.next();
        const added = simulated(position) - 7200;
        if (added <= allowed) most = Math.max(most, added);
        search.tell(position, simulated(position));
      }
      expect(most, `${allowed} s allowed`).toBeGreaterThan(allowed * 0.6);
    }
  });
});
