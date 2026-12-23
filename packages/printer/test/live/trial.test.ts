import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { hush } from '@u1-hush/core';
import { endTrial, endTrialOnLeave, holdMinutes, printerNow, queryObjects, runCommand, setNight, trialHolds, trialProblem, trialSwitch, uploadGcode } from '../../src/index.js';
import { cancelPrint, limits, printer, ready, startPrint, until, wait } from './rig.js';

/** The quick test of the noise meter switches a print that runs, on Snapmaker's Klipper live in Docker. */
const PRINTER = printer('trial');
const PACK = readFileSync(new URL('../../../../firmware/hush.cfg', import.meta.url), 'utf8');
const MINUTES = 6 * 60;

/** Everything Hush's macros keep about what is on and what is planned. */
async function kept(): Promise<Record<string, unknown>> {
  const all = (await queryObjects(PRINTER, ['gcode_macro _HUSH']))['gcode_macro _HUSH'] ?? {};
  return Object.fromEntries(['mode', 'until', 'loud_until', 'timer_start', 'timer_stop', 'own_night'].map((name) => [name, all[name]]));
}
const OFF = { mode: 'off', until: -1, loud_until: -1, timer_start: -1, timer_stop: -1, own_night: false };

beforeAll(() => ready(PRINTER));
afterAll(() => cancelPrint(PRINTER));

it('says why it cannot, before anything is switched', async () => {
  expect(await trialProblem(PRINTER, MINUTES)).toMatch(/^Hush is not on this printer yet/);
  await setNight(PRINTER, PACK, { hours: null });
  expect(await trialProblem(PRINTER, MINUTES)).toMatch(/^Nothing is printing/);
  await startPrint(PRINTER, 1500);
  await until('the second layer', async () => (((await printerNow(PRINTER)).print.layer ?? 0) > 2 ? true : null));
  expect(await trialProblem(PRINTER, 30)).toBeNull();

  await runCommand(PRINTER, 'HUSH LEVEL=night');
  expect(await trialProblem(PRINTER, 30)).toMatch(/^Quiet mode is on already/);
  await runCommand(PRINTER, 'HUSH_OFF');
  await runCommand(PRINTER, 'HUSH_IN MINUTES=90');
  expect(await trialProblem(PRINTER, 30)).toMatch(/^Quiet mode has something planned already/);
  await runCommand(PRINTER, 'HUSH_CANCEL_TIMERS');
  // Night hours that begin in the middle of the test would switch it against the test.
  const clock = (await printerNow(PRINTER)).quiet.clock as string;
  const [hour, minute] = clock.split(' ').at(-1)!.split(':').map(Number) as [number, number];
  const at = (hour * 60 + minute + 4) % 1440;
  const text = (n: number): string => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
  await runCommand(PRINTER, `HUSH_NIGHT START=${text(at)} END=${text((at + 120) % 1440)}`);
  expect(await trialProblem(PRINTER, MINUTES)).toBe(`The night hours start at ${text(at)}, which is before the test would be done.`);
  await runCommand(PRINTER, 'HUSH_NIGHT OFF=1');
  expect(await kept()).toEqual(OFF);
});

it('switches the print that runs to quiet and back, and leaves nothing behind', async () => {
  await trialSwitch(PRINTER, 'silent', holdMinutes(38));
  expect(await limits(PRINTER)).toMatchObject({ v: 170, state: 'printing' });
  expect(await trialHolds(PRINTER, 'silent')).toBe(true);
  expect(await kept()).toMatchObject({ mode: 'on', timer_stop: 3 });
  await trialSwitch(PRINTER, null, holdMinutes(38));
  expect(await limits(PRINTER)).toMatchObject({ v: 500, state: 'printing' });
  expect(await kept()).toEqual(OFF);

  await trialSwitch(PRINTER, 'evening', 3);
  // Somebody types HUSH_OFF in the console while the meter listens.
  await runCommand(PRINTER, 'HUSH_OFF');
  expect(await trialHolds(PRINTER, 'evening')).toBe(false);
  await trialSwitch(PRINTER, 'evening', 3);
  await endTrial(PRINTER);
  expect(await kept()).toEqual(OFF);
});

it('goes back by itself: when the page closes at once, and when the page is gone by the timer of the printer', async () => {
  await trialSwitch(PRINTER, 'night', 3);
  endTrialOnLeave(PRINTER);
  await until('off after the page closed', async () => ((await kept())['mode'] === 'off' ? true : null));
  expect(await kept()).toEqual(OFF);

  // Now nobody sends anything any more. The firmware's own timer, not a test calling its body.
  await trialSwitch(PRINTER, 'night', 1);
  await wait(45_000);
  expect((await kept())['mode']).toBe('on');
  await wait(18_000);
  expect(await kept()).toEqual(OFF);
  expect(await limits(PRINTER)).toMatchObject({ v: 500, state: 'printing' });
});

it('does not take a file from Hush for a normal print', async () => {
  await cancelPrint(PRINTER);
  const sliced = new Uint8Array(readFileSync(new URL('../../../../fixtures/corpus/box-1t-pla.gcode', import.meta.url)));
  const head = Buffer.from(hush(sliced, { level: 'night' }).output).toString().split('\n').slice(0, 40).filter((line) => line.startsWith(';'));
  const body = ['M83', 'G1 X10 Y10 F6000', 'SET_PRINT_STATS_INFO TOTAL_LAYER=9 CURRENT_LAYER=3', ...Array.from({ length: 200 }, () => 'G4 P100')];
  await uploadGcode(PRINTER, new Blob([[...head, ...body].join('\n')]), 'quiet one.gcode', 'my prints');
  await fetch(`${PRINTER}/printer/print/start?filename=${encodeURIComponent('my prints/quiet one.gcode')}`, { method: 'POST' });
  await until('layer 3', async () => ((await printerNow(PRINTER)).print.layer === 3 ? true : null));
  expect(await trialProblem(PRINTER, 5)).toMatch(/^This print is quiet already/);
});
