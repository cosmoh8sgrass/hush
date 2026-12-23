import { readFileSync } from 'node:fs';
import { withWait } from '@u1-hush/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { PrinterBusy, clockOf, printerNow, queryObjects, runCommand, setNight, switchQuiet, uploadGcode } from '../../src/index.js';
import { cancelPrint, printer, ready, startPrint, until, wait } from './rig.js';

/** Quiet mode of a printer that is running, on Snapmaker's Klipper and Moonraker live in Docker. */
const PRINTER = printer('now');
const PACK = readFileSync(new URL('../../../../firmware/hush.cfg', import.meta.url), 'utf8');

/** The containers run on UTC, so the Date header is their wall clock. */
const printersClock = async (): Promise<Date> => new Date((await fetch(`${PRINTER}/server/info`)).headers.get('date') as string);
const printersMinute = async (): Promise<number> => {
  const at = await printersClock();
  return at.getUTCHours() * 60 + at.getUTCMinutes();
};

/** "Wed 20:15" as minutes after midnight. */
const minuteIn = (clock: string | null): number => Number(clock?.slice(4, 6)) * 60 + Number(clock?.slice(7));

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
  // For so long: the printer counts it, whatever the time is where the owner is.
  const from = minuteIn(loud.quiet.clock);
  const { reason } = await switchQuiet(PRINTER, { on: true, minutes: 90 }, () => new Date(2026, 11, 23, 4, 40));
  expect([90, 91].map((later) => `It lasts until ${clockOf((from + later) % 1440)}, for every print.`)).toContain(reason);
  await switchQuiet(PRINTER, { on: false });
  await expect(switchQuiet(PRINTER, { on: true, level: 'own' })).rejects.toThrow(/^there are no limits of your own yet/i);
  await cancelPrint(PRINTER);
  expect(await switchQuiet(PRINTER, { on: false })).toMatchObject({ print: { state: 'cancelled', secondsLeft: null }, reason: 'No night hours are set.' });
});

it('goes by the owner\'s clock for a time of day, on a printer whose own clock is wrong', async () => {
  // The owner's clock is five hours ahead, and the end is one minute from now on it.
  const mine = await printersClock();
  const owners = new Date(mine.getUTCFullYear(), mine.getUTCMonth(), mine.getUTCDate(), mine.getUTCHours() + 5, mine.getUTCMinutes(), mine.getUTCSeconds());
  const end = new Date(owners.getTime() + 60_000).toTimeString().slice(0, 5);
  await switchQuiet(PRINTER, { on: true, until: end }, () => owners);
  await wait(1000);
  expect((await printerNow(PRINTER)).quiet.mode).toBe('armed');
  // The firmware's own timer, not a test calling its body.
  await wait(60_000);
  expect(await printerNow(PRINTER)).toMatchObject({ quiet: { mode: 'off' } });
});

it('leaves the clock of the night hours alone', async () => {
  const at = await printersMinute();
  // Set at home, five and a half hours ahead of the printer's clock.
  const home = await printersClock();
  await setNight(PRINTER, PACK, { hours: `${clockOf((at + 600) % 1440)}-${clockOf((at + 660) % 1440)}` }, { now: () => new Date(home.getUTCFullYear(), home.getUTCMonth(), home.getUTCDate(), home.getUTCHours() + 5, home.getUTCMinutes() + 30) });
  const { quiet } = await printerNow(PRINTER);
  // Then switched from a computer on another clock.
  const away = () => new Date(2026, 11, 20, 3, 0);
  await switchQuiet(PRINTER, { on: true, minutes: 60 }, away);
  await switchQuiet(PRINTER, { on: true, until: '07:00' }, away);
  const after = (await switchQuiet(PRINTER, { on: false }, away)).quiet;
  expect((minuteIn(after.clock) - minuteIn(quiet.clock) + 1440) % 1440).toBeLessThanOrEqual(1);
  expect(after.clock?.slice(0, 3)).toBe(quiet.clock?.slice(0, 3));
  await setNight(PRINTER, PACK, { hours: null });
});

it('says of a printer in a long step that it will do it, and it does', async () => {
  await runCommand(PRINTER, 'HUSH_OFF');
  // Heating is such a step. Nobody waits for the answer to this one.
  void fetch(`${PRINTER}/printer/gcode/script?script=${encodeURIComponent('G4 P14000\nM400')}`, { method: 'POST' }).catch(() => undefined);
  await wait(1500);
  await expect(switchQuiet(PRINTER, { on: true, level: 'silent' })).rejects.toThrow(PrinterBusy);
  await until('done after all', async () => ((await printerNow(PRINTER)).quiet.mode === 'armed' ? true : null));
  await runCommand(PRINTER, 'HUSH_OFF');
}, 60_000);

it('answers the addresses in docs/SMART-HOME.md, as they are written there', async () => {
  const doc = readFileSync(new URL('../../../../docs/SMART-HOME.md', import.meta.url), 'utf8').replaceAll('http://192.168.1.42:7125', PRINTER);
  const resource = /resource: "([^"]+)"/.exec(doc)?.[1] as string;
  const mode = async (): Promise<unknown> => {
    const { result } = (await (await fetch(resource)).json()) as { result: { status: Record<string, unknown> } };
    return result.status['gcode_macro _HUSH'];
  };
  const send = async (url: string, method = 'POST'): Promise<void> => {
    expect(await (await fetch(url, { method })).json()).toEqual({ result: 'ok' });
  };
  await runCommand(PRINTER, 'HUSH_OFF');
  // As a phone sends them, and as a plain link does.
  const [toggle, until] = [...doc.matchAll(/^http:\S+$/gm)].map(([url]) => url) as [string, string];
  await send(toggle);
  expect(await mode()).toMatchObject({ mode: 'armed' });
  await send(toggle, 'GET');
  expect(await mode()).toMatchObject({ mode: 'off' });
  await send(until);
  expect(await printerNow(PRINTER)).toMatchObject({ reason: expect.stringContaining('It lasts until 07:00') });

  // The table, through the address that Home Assistant fills in.
  const template = /url: "([^"]+)"/.exec(doc)?.[1] as string;
  const commands = [...doc.matchAll(/^\|[^|]+\| `(HUSH[^`]*)` \|$/gm)].map(([, command]) => command as string);
  expect(commands).toHaveLength(7);
  for (const command of commands.filter((name) => name !== 'HUSH_TOGGLE')) {
    await send(template.replace('{{ command | urlencode }}', encodeURIComponent(command)));
    expect(await mode(), command).toMatchObject({ mode: command.startsWith('HUSH_OFF') ? 'off' : 'armed', ...(command.includes('silent') ? { level: 'silent' } : {}) });
  }
});

describe('a print made to wait', () => {
  /** Two moves that are easy to see, behind a wait of so many seconds. */
  const startWaiting = async (seconds: number): Promise<void> => {
    const file = withWait(new TextEncoder().encode('G90\nG1 X50 Y50 F6000\nG4 P20000\nG1 X60 Y60 F6000\n'), seconds, 60);
    await uploadGcode(PRINTER, new Blob([file as Uint8Array<ArrayBuffer>]), 'waiting.gcode');
    await runCommand(PRINTER, 'G90\nG1 X10 Y10 F6000');
    expect(await (await fetch(`${PRINTER}/printer/print/start?filename=waiting.gcode`, { method: 'POST' })).json()).toEqual({ result: 'ok' });
  };
  const look = async () => {
    const got = await queryObjects(PRINTER, ['print_stats', 'display_status', 'idle_timeout', 'gcode_move']);
    return {
      state: got['print_stats']?.['state'],
      says: got['display_status']?.['message'],
      busy: got['idle_timeout']?.['state'],
      x: Math.round((got['gcode_move']?.['gcode_position'] as number[])[0] as number),
    };
  };

  it('stands still until the time has come, then begins by itself', async () => {
    const pressed = Date.now();
    await startWaiting(20);
    await wait(8000);
    expect(await look()).toEqual({ state: 'printing', says: 'Hush: the print begins in 1 min', busy: 'Printing', x: 10 });
    await until('the first move', async () => ((await look()).x === 50 ? true : null));
    // Klipper reads up to two seconds ahead of what the printer does.
    expect(Date.now() - pressed).toBeGreaterThan(17_000);
    expect(await look()).toMatchObject({ state: 'printing', says: null });
    await cancelPrint(PRINTER);
  });

  it('can be cancelled at any time in a wait of hours', async () => {
    await startWaiting(8 * 3600);
    await wait(12_000);
    expect(await look()).toMatchObject({ state: 'printing', says: 'Hush: the print begins in 8 h', x: 10 });
    const asked = Date.now();
    await cancelPrint(PRINTER);
    expect(Date.now() - asked).toBeLessThan(10_000);
  });
});
