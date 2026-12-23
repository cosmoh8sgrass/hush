import { indexGcode, simulate, type PlannedMove } from '@u1-hush/sim';
import { describe, expect, it } from 'vitest';
import { CHECKED_ACCELS, CHECKED_SPEEDS, STOCK, speedCheckFile } from '../src/index.js';

const { gcode, plan } = speedCheckFile();
const source = new TextEncoder().encode(gcode);

describe('the speed check file', () => {
  it('drives every speed and acceleration it says, when it says so', () => {
    const index = indexGcode(source);
    const moves: PlannedMove[] = [];
    simulate(source, { index, onMove: (move) => moves.push(structuredClone(move)) });
    const first = moves.find((move) => move.cruiseV > 51)!.startTime - plan.segments.find((s) => !s.quiet)!.start;
    for (const { level, start, end } of plan.segments) {
      const during = moves.filter((move) => move.startTime - first > start - 0.02 && move.startTime - first < end - 0.02);
      const [kind, value] = level.split('-');
      if (kind === 'still') expect(during, `${start}`).toEqual([]);
      if (kind === 'speed') expect(during.every((move) => Math.abs(move.cruiseV - Number(value)) < 0.01 && move.accel === 10_000), level).toBe(true);
      if (kind === 'accel') expect(during.every((move) => Math.abs(move.cruiseV - 200) < 0.01 && move.accel === Number(value)), level).toBe(true);
      if (kind !== 'still') expect(during.length, level).toBeGreaterThan(kind === 'move' ? 0 : 3);
    }
    for (const level of [...CHECKED_SPEEDS.map((v) => `speed-${v}`), ...CHECKED_ACCELS.map((a) => `accel-${a}`)]) expect(plan.segments.filter((s) => s.level === level)).toHaveLength(2);
  });

  it('asks for nothing a sliced file does not: no heat, no filament, no Z, inside the plate, no faster than stock', () => {
    const commands = gcode.split('\n').filter((line) => line !== '' && !line.startsWith(';'));
    expect(new Set(commands.map((line) => line.split(' ')[0]))).toEqual(new Set(['M220', 'G28', 'T0', 'G90', 'M204', 'G1', 'G4', 'PARK_EXTRUDER', 'G0', 'M84']));
    for (const line of commands.filter((l) => /^G[01] /.test(l))) {
      expect(line).toMatch(/^G[01]( X\d+)?( Y\d+)?( F\d+)?$/);
      for (const [, , value] of line.matchAll(/([XY])(\d+)/g)) expect(Number(value)).toBeLessThanOrEqual(195);
      expect(Number(/F(\d+)/.exec(line)?.[1] ?? 0) / 60).toBeLessThanOrEqual(STOCK.maxVelocity);
    }
    for (const line of commands.filter((l) => l.startsWith('M204'))) expect(Number(line.slice(6))).toBeLessThanOrEqual(10_000);
  });
});
