import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { simulate } from '@u1-hush/sim';
import { hush } from '../src/index.js';
import type { LevelId } from '../src/types.js';

/**
 * Snapmaker's Motor Vibration Compensation is tuned at 5 to 205 mm/s on a 45° diagonal, where one
 * motor turns √2 times faster (klippy/extras/phase_stepping_calibrate.py). docs/WHY-QUIETER.md, the
 * README and the site say how much of a print runs a motor faster than that. This keeps them true.
 */
const TUNED_TO = 205 * Math.SQRT2;

interface Beyond {
  /** Share of the XY distance with a motor above TUNED_TO, percent. */
  distance: number;
  /** Fastest either motor turns, mm of belt per second. */
  fastest: number;
}

function beyondTuning(gcode: Uint8Array): Beyond {
  let all = 0;
  let beyond = 0;
  let fastest = 0;
  simulate(gcode, {
    onMove: (move) => {
      const [dx, dy, dz] = move.delta;
      if (move.layer < 1 || (dx === 0 && dy === 0)) return;
      const length = Math.hypot(dx, dy, dz);
      // CoreXY: one motor follows x + y, the other x - y.
      const belt = Math.max(Math.abs(dx + dy), Math.abs(dx - dy)) / length;
      const limit = TUNED_TO / belt;
      const ramp = (from: number, to: number, time: number): number => {
        const low = Math.min(from, to);
        const high = Math.max(from, to);
        if (time <= 0 || high <= limit) return 0;
        if (low >= limit) return ((low + high) / 2) * time;
        return ((high + limit) / 2) * ((time * (high - limit)) / (high - low));
      };
      all += length;
      beyond += ramp(move.startV, move.cruiseV, move.accelT) + ramp(move.cruiseV, move.cruiseV, move.cruiseT) + ramp(move.cruiseV, move.endV, move.decelT);
      fastest = Math.max(fastest, move.cruiseV * belt);
    },
  });
  return { distance: Math.round((beyond / all) * 1000) / 10, fastest: Math.round(fastest) };
}

it.each([
  ['box-1t-pla.gcode', { normal: [8.4, 707], evening: [4.2, 424], night: [0, 283], silent: [0, 170] }],
  ['quad-4t-pla.gcode', { normal: [34.4, 707], evening: [31.5, 424], night: [0, 283], silent: [0, 170] }],
] as const)('%s: how much of it runs a motor faster than the calibration tests', (name, expected) => {
  const source = new Uint8Array(readFileSync(new URL(`../../../fixtures/corpus/${name}`, import.meta.url)));
  for (const [level, [distance, fastest]] of Object.entries(expected) as Array<[LevelId, readonly [number, number]]>) {
    const gcode = level === 'normal' ? source : hush(source, { level }).output;
    expect(beyondTuning(gcode), level).toEqual({ distance, fastest });
  }
});
