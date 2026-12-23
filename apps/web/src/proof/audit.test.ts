import { readFileSync } from 'node:fs';
import { checkInvariants, hush, LEVELS, openPrintFile, unhush } from '@u1-hush/core';
import { describe, expect, it } from 'vitest';
import { EVIDENCE } from '../lib/evidence';
import { countMoves, OVER, sameBytes, spoil } from './audit';

const plateOf = (name: string): Uint8Array =>
  openPrintFile(new Uint8Array(readFileSync(new URL(`../../public/samples/${name}`, import.meta.url))), name).plates[0]!.gcode;
const quiet = (gcode: Uint8Array, level: 'evening' | 'night' | 'silent') => hush(gcode, { level, startAt: 0, utcOffsetMinutes: 0 });

// The page puts its own count next to the firmware's, so they have to be the same count.
describe.each(EVIDENCE.whole)('$input at $level', (firmware) => {
  const sliced = plateOf(firmware.input);
  it('counts the moves Snapmaker\'s firmware planned, and the same ones over the limits', () => {
    const before = countMoves(sliced, LEVELS[firmware.level]);
    const after = countMoves(quiet(sliced, firmware.level).output, LEVELS[firmware.level]);
    expect({ moves: before.speeds.length, over: before.over }).toEqual({ moves: firmware.moves, over: firmware.overAsSliced });
    expect({ moves: after.speeds.length, over: after.over }).toEqual({ moves: firmware.moves, over: firmware.overQuiet });
    expect(Math.abs(after.seconds - firmware.quietSeconds)).toBeLessThan(0.4);
  });
});

it.each(['evening', 'night', 'silent'] as const)('catches one line with its sliced speed put back, at %s', (level) => {
  for (const name of ['box-1t-pla.gcode.3mf', 'quad-4t-pla.gcode.3mf']) {
    const sliced = plateOf(name);
    const { output } = quiet(sliced, level);
    const spoiled = spoil(output, countMoves(output, LEVELS[level]).longTravels)!;
    const count = countMoves(spoiled.output, LEVELS[level]);
    expect(count.over).toBeGreaterThan(0);
    expect(count.first?.line).toBe(spoiled.line);
    expect(count.marks.filter((mark) => mark === OVER)).toHaveLength(count.over);
    // Two checks see it, and it can still be undone.
    expect(checkInvariants(sliced, spoiled.output).violations.length).toBeGreaterThan(0);
    expect(sameBytes(unhush(spoiled.output), sliced)).toBe(sliced.length);
  }
});

it('finds the first byte that differs', () => {
  expect(sameBytes(Uint8Array.of(1, 2, 3), Uint8Array.of(1, 2, 4))).toBe(2);
});
