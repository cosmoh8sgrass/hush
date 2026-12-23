import { readFileSync } from 'node:fs';
import { beforeAll, expect, it } from 'vitest';
import { hush } from '@u1-hush/core';
import { leftLimits, queryObjects, resetLimits, runCommand, uploadGcode } from '../../src/index.js';
import { cancelPrint, limits, printer, ready, startPrint, until } from './rig.js';

/** Quiet limits that a cancelled print leaves behind, on Snapmaker's Klipper live in Docker. */
const PRINTER = printer('limits');
const SLICED = new Uint8Array(readFileSync(new URL('../../../../fixtures/corpus/box-1t-pla.gcode', import.meta.url)));

beforeAll(() => ready(PRINTER));

/** The lines of a quiet file that set limits, at the point in its first quiet layer where they all hold. */
function limitLines(level: 'evening' | 'night' | 'silent'): string {
  const lines = Buffer.from(hush(SLICED, { level }).output).toString().split('\n');
  return lines.filter((line) => /^SET_(VELOCITY_LIMIT|MAX_Z_)/.test(line)).slice(0, 12).join('\n');
}

/** Start a print that sets the limits of a quiet file and then goes on for a while, and cancel it there. */
async function cancelQuiet(level: 'evening' | 'night' | 'silent'): Promise<void> {
  await uploadGcode(PRINTER, new Blob([`M83\nG1 X10 Y10 F6000\n${limitLines(level)}\n${'G4 P100\n'.repeat(300)}`]), 'cancelled.gcode');
  await fetch(`${PRINTER}/printer/print/start?filename=cancelled.gcode`, { method: 'POST' });
  await until('the quiet limits', async () => (Number((await queryObjects(PRINTER, ['virtual_sdcard']))['virtual_sdcard']?.['progress']) > 0.3 ? true : null));
  expect(await leftLimits(PRINTER)).toEqual({ idle: false, low: [] });
  await expect(resetLimits(PRINTER)).rejects.toThrow(/printer is busy.*Nothing was changed/);
  await cancelPrint(PRINTER);
}

it('says nothing about a printer with its own limits, or with the acceleration of the last sliced file', async () => {
  expect(await leftLimits(PRINTER)).toEqual({ idle: true, low: [] });
  await runCommand(PRINTER, 'SET_VELOCITY_LIMIT ACCEL=2000 ACCEL_TO_DECEL=1000');
  expect(await leftLimits(PRINTER)).toEqual({ idle: true, low: [] });
});

it.each(['evening', 'silent'] as const)('finds what a cancelled print at %s left behind, and puts the printer\'s own limits back', async (level) => {
  await cancelQuiet(level);
  const { idle, low } = await leftLimits(PRINTER);
  expect(idle).toBe(true);
  const found = Object.fromEntries(low.map(({ words, now, own }) => [words, [now, own]]));
  expect(found).toMatchObject(level === 'evening' ? { 'bed speed': [20, 30], 'bed acceleration': [250, 500] } : { 'corner speed': [5, 8], 'bed speed': [10, 30], 'bed acceleration': [150, 500] });

  expect(await resetLimits(PRINTER)).toEqual(low);
  expect(await leftLimits(PRINTER)).toEqual({ idle: true, low: [] });
  expect(await limits(PRINTER)).toMatchObject({ v: 500, a: 20000 });
  expect((await queryObjects(PRINTER, ['toolhead']))['toolhead']).toMatchObject({ minimum_cruise_ratio: 0.5, square_corner_velocity: 8 });
  // The question that finds them out does not change them.
  expect(await runCommand(PRINTER, 'SET_MAX_Z_ACCEL')).toEqual(['printer max z accel: 500.0']);
});

it('leaves the limits of a print that runs alone', async () => {
  await startPrint(PRINTER);
  await runCommand(PRINTER, 'SET_VELOCITY_LIMIT VELOCITY=200');
  await expect(resetLimits(PRINTER)).rejects.toThrow(/Nothing was changed/);
  expect(await limits(PRINTER)).toMatchObject({ v: 200, state: 'printing' });
  await cancelPrint(PRINTER);
  await resetLimits(PRINTER);
});
