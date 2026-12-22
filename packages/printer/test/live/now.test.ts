import { readFileSync } from 'node:fs';
import { beforeAll, expect, it } from 'vitest';
import { printerNow, runCommand, setNight, switchQuiet } from '../../src/index.js';
import { cancelPrint, ready, startPrint, until, wait } from './rig.js';

/** Quiet mode of a printer that is running, on Snapmaker's Klipper and Moonraker live in Docker. */
const PRINTER = 'http://127.0.0.1:17228';
const PACK = readFileSync(new URL('../../../../firmware/hush.cfg', import.meta.url), 'utf8');

beforeAll(() => ready(PRINTER));

it('says what a printer does that has no macros yet, and does not try to switch it', async () => {
  expect(await printerNow(PRINTER)).toMatchObject({ print: { state: 'idle', file: null }, quiet: { installed: false }, limits: { velocity: 500, accel: 20000, asked: null }, chamber: 31, coverFan: 0, light: false });
  await expect(switchQuiet(PRINTER, { on: true })).rejects.toThrow(/not on this printer yet/);
});

it('switches a running print, and reports the print, the limits and the fan of the cover', async () => {
  await setNight(PRINTER, PACK, { hours: null });
  const waiting = await switchQuiet(PRINTER, { on: true });
  expect(waiting).toMatchObject({ quiet: { mode: 'armed' }, reason: 'It starts with the first layer of the next print. It lasts until that print ends.' });
  await runCommand(PRINTER, 'SET_PURIFIER_MODE MODE=1 DESIRE_TEMP=42 ALARM_TEMP=48 FAN_SPEED=0.6');
  await startPrint(PRINTER);
  const quiet = await until('quiet', async () => {
    const now = await printerNow(PRINTER);
    return now.quiet.mode === 'on' ? now : null;
  });
  expect(quiet).toMatchObject({ print: { state: 'printing', file: 'rig.gcode', layers: 400 }, limits: { velocity: 200, asked: { velocity: 500 } }, coverFan: 0.3 });
  await until('a time left', async () => (await printerNow(PRINTER)).print.secondsLeft);

  const silent = await switchQuiet(PRINTER, { on: true, level: 'silent', until: '07:00' });
  expect(silent).toMatchObject({ quiet: { mode: 'on', level: 'silent' }, reason: 'It lasts until 07:00, for every print.', limits: { velocity: 170 }, coverFan: 0 });
  const loud = await switchQuiet(PRINTER, { on: false, until: '22:00' });
  expect(loud).toMatchObject({ quiet: { mode: 'off' }, reason: 'Loud until 22:00. Then quiet mode comes back on.', limits: { velocity: 500, asked: null }, coverFan: 0.6 });
  await expect(switchQuiet(PRINTER, { on: true, level: 'own' })).rejects.toThrow(/^there are no limits of your own yet/i);
  await cancelPrint(PRINTER);
  expect(await switchQuiet(PRINTER, { on: false })).toMatchObject({ print: { state: 'cancelled', secondsLeft: null }, reason: 'No night hours are set.' });
});

it('goes by the owner\'s clock for a time of day, on a printer whose own clock is wrong', async () => {
  const printers = Date.parse((await fetch(`${PRINTER}/server/info`)).headers.get('date') as string);
  // The owner's clock is five hours ahead, and the end is one minute from now on it.
  const mine = new Date(printers);
  const owners = new Date(mine.getUTCFullYear(), mine.getUTCMonth(), mine.getUTCDate(), mine.getUTCHours() + 5, mine.getUTCMinutes(), mine.getUTCSeconds());
  const end = new Date(owners.getTime() + 60_000).toTimeString().slice(0, 5);
  await switchQuiet(PRINTER, { on: true, until: end }, () => owners);
  await wait(1000);
  expect((await printerNow(PRINTER)).quiet.mode).toBe('armed');
  // The firmware's own timer, not a test calling its body.
  await wait(60_000);
  expect(await printerNow(PRINTER)).toMatchObject({ quiet: { mode: 'off' } });
});
