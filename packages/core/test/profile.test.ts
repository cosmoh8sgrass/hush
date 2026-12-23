import { indexGcode, simulate } from '@u1-hush/sim';
import { describe, expect, it } from 'vitest';
import { FAST_SPEED, profileOf, secondsAbove } from '../src/index.js';
import { bytes } from './fixtures.js';
import { fixture } from './files.js';

describe('profileOf', () => {
  it('counts the time above a speed the way stepping through the ramps does', () => {
    const move = { startV: 20, cruiseV: 300, endV: 60, accelT: 0.28, cruiseT: 0.4, decelT: 0.24 };
    for (const speed of [10, 20, 45, 60, 150, 299, 300, 400]) {
      let stepped = 0;
      const dt = 1e-5;
      for (let t = dt / 2; t < 0.92; t += dt) {
        const v = t < 0.28 ? 20 + (280 * t) / 0.28 : t < 0.68 ? 300 : 300 - (240 * (t - 0.68)) / 0.24;
        if (v > speed) stepped += dt;
      }
      expect(secondsAbove(move, speed)).toBeCloseTo(stepped, 3);
    }
  });

  it('agrees with the simulator on what both of them count', () => {
    const gcode = fixture('quad-4t-pla.gcode');
    const index = indexGcode(gcode);
    const profile = profileOf(gcode, [0.001, 100, FAST_SPEED], { index });
    const sim = simulate(gcode, { index });
    expect(profile.time).toBe(sim.total.time);
    expect(Math.max(profile.topPrint, profile.topTravel, profile.topFirmware)).toBeCloseTo(sim.total.peakVelocity, 6);
    expect(Math.max(profile.topAccel, profile.topFirmwareAccel)).toBeCloseTo(sim.total.peakAccel, 6);
    expect(profile.hardStarts).toBe(sim.total.hardStarts);
    expect(Object.values(profile.joltsBy).reduce((sum, count) => sum + count, 0)).toBe(profile.hardStarts);
    // In motion at all: never longer than the time that is not spent waiting.
    expect(profile.above[0]?.seconds).toBeLessThan(sim.total.time - sim.total.waitTime);
    expect(profile.above[1]?.seconds).toBeLessThan(profile.above[0]?.seconds as number);
    expect(profile.above[2]?.seconds).toBe(profile.fastTime);
    // A hop is a turn at its top and one at its foot; the start routine has a few of its own.
    expect(Math.abs(profile.bedHops - sim.total.zReversals / 2)).toBeLessThan(4);
    expect(profile.filament).toBe(20.89);
  });

  it('counts a lift made of many moves as one hop, and a new layer without a lift as none', () => {
    const layer = (n: number, moves: string[]): string[] => [';LAYER_CHANGE', `;Z:${n * 0.2}`, ';HEIGHT:0.2', `G1 Z${n * 0.2} F600`, ...moves, 'G1 X60 E1 F6000', 'G1 X20 E1'];
    const spiral = ['G1 X21 Y21 Z0.3', 'G1 X22 Y20 Z0.4', 'G1 X20 Y20 Z0.6', 'G1 X50 Y50 F12000', 'G1 Z0.2 F600'];
    const lines = ['G28', 'G90', 'M83', ...layer(1, spiral), ...layer(2, []), ...layer(3, [])];
    expect(profileOf(bytes(`${lines.join('\n')}\n`), []).bedHops).toBe(1);
  });
});
