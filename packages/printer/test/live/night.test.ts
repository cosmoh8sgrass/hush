import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  NO_SETTINGS,
  PrinterError,
  clockOf,
  deleteConfig,
  nightStatus,
  printerInfo,
  queryObjects,
  readConfig,
  removeNight,
  restartAndWait,
  runCommand,
  setNight,
  settingsIn,
  writeConfig,
} from '../../src/index.js';
import { cancelPrint, limits, printer, ready, startPrint, until, wait } from './rig.js';

/**
 * Night hours, end to end: Snapmaker's Klipper and Moonraker running live in Docker (see
 * test/live-rig/Dockerfile), the shipped fluidd.cfg and moonraker.conf, the real hush.cfg and the
 * real clock. The printers are started by test/live-rig/run.sh. What is missing is the machine.
 */
const STOCK = printer('stock');
const LOCKED = printer('locked');
const EXTENDED = printer('extended');
const PACK = readFileSync(new URL('../../../../firmware/hush.cfg', import.meta.url), 'utf8');

/** The printer's own clock, as minutes after its midnight. Its time zone is the container's, not this computer's. */
let printerMinute = 0;
let printerDay = new Date();
/** An owner's clock that reads the same as the printer's, or is so many minutes ahead of it. */
const printerClock = (ahead = 0) => (): Date => new Date(printerDay.getUTCFullYear(), printerDay.getUTCMonth(), printerDay.getUTCDate(), 0, printerMinute + ahead);
const dayName = (ahead = 0): string => printerClock(ahead)().toLocaleDateString('en', { weekday: 'short' });
/** Night hours that cover the printer's "now", or start two hours from it. */
let around = '';
let later = '';

beforeAll(async () => {
  await Promise.all([STOCK, LOCKED, EXTENDED].map(ready));
  const date = (await fetch(`${STOCK}/server/info`)).headers.get('date');
  // The containers run on UTC, so the Date header is their wall clock.
  printerDay = new Date(date as string);
  printerMinute = printerDay.getUTCHours() * 60 + printerDay.getUTCMinutes();
  around = `${clockOf(printerMinute - 60)}-${clockOf(printerMinute + 240)}`;
  later = `${clockOf(printerMinute + 120)}-${clockOf(printerMinute + 240)}`;
});

describe('a printer with Advanced Mode off', () => {
  it('is told what to switch on, and is left alone', async () => {
    const before = await readConfig(LOCKED, 'printer.cfg');
    await expect(setNight(LOCKED, PACK, { hours: around })).rejects.toThrow(/Advanced Mode/);
    expect(await readConfig(LOCKED, 'hush.cfg')).toBeNull();
    expect(await readConfig(LOCKED, 'printer.cfg')).toBe(before);
  });
});

describe('a printer on stock firmware', () => {
  let original = '';

  it('is not restarted in the middle of a print', async () => {
    original = (await readConfig(STOCK, 'printer.cfg')) as string;
    await startPrint(STOCK);
    await expect(setNight(STOCK, PACK, { hours: around })).rejects.toThrow(/printing/);
    expect((await limits(STOCK)).state).toBe('printing');
    expect(await readConfig(STOCK, 'hush.cfg')).toBeNull();
    await cancelPrint(STOCK);
  });

  it('is not restarted while it levels the bed, loads filament or updates itself, which is no print', async () => {
    await runCommand(STOCK, 'SET_MAIN_STATE MAIN_STATE=BED_LEVELING');
    await expect(setNight(STOCK, PACK, { hours: around })).rejects.toThrow(/busy, for example levelling the bed/);
    expect(await readConfig(STOCK, 'hush.cfg')).toBeNull();
    expect(await readConfig(STOCK, 'printer.cfg')).toBe(original);
    await runCommand(STOCK, 'SET_MAIN_STATE MAIN_STATE=IDLE');
  });

  it('goes back to exactly what it was when Klipper refuses the file', async () => {
    const broken = PACK.replace('[gcode_macro HUSH_OFF]', '[gcode_macro HUSH_OFF]\nrename_existing: NO_SUCH_COMMAND');
    const steps: string[] = [];
    const attempt = setNight(STOCK, broken, { hours: around }, { onStep: (s) => steps.push(s) });
    await expect(attempt).rejects.toThrow(/every file was put back and the printer is ready again\. Klipper said: Existing command 'HUSH_OFF' not found/);
    expect((await printerInfo(STOCK)).state).toBe('ready');
    expect(await readConfig(STOCK, 'printer.cfg')).toBe(original);
    expect(await readConfig(STOCK, 'hush.cfg')).toBeNull();
    expect(steps.join('. ')).toMatch(/Putting everything back/);
  });

  it('gets the macros, one include line, a backup and the night hours', async () => {
    const change = await setNight(STOCK, PACK, { hours: around }, { now: printerClock() });
    expect(change).toMatchObject({ layout: 'stock', written: ['hush.cfg', 'printer.cfg'], backup: 'printer.cfg.before-hush', old: null, restarted: true, clockCorrected: 0 });
    expect(change.status).toMatchObject({ installed: true, outdated: false, hours: `${around}=night`, mode: 'armed', level: 'night', skipped: false, next: { at: clockOf(printerMinute + 240), level: null } });
    expect((await readConfig(STOCK, 'printer.cfg'))?.split('\n').slice(0, 2)).toEqual(['[include fluidd.cfg]', '[include hush.cfg]']);
    expect(await readConfig(STOCK, 'printer.cfg.before-hush')).toBe(original);
  });

  it('prints quietly from the first layer on, with nothing typed', async () => {
    await startPrint(STOCK);
    // The start sequence is left at stock limits, however long it takes.
    let atLayerZero = 0;
    for (let layer = 0; layer === 0; await wait(200)) {
      const got = await queryObjects(STOCK, ['toolhead', 'print_stats']);
      layer = Number((got['print_stats']?.['info'] as { current_layer: number | null }).current_layer ?? 0);
      if (layer === 0) {
        expect(got['toolhead']?.['max_velocity']).toBe(500);
        atLayerZero++;
      }
    }
    expect(atLayerZero).toBeGreaterThan(5);
    await until('quiet', async () => ((await limits(STOCK)).v === 200 ? true : null));
    await wait(1000);
    expect(await limits(STOCK)).toEqual({ v: 200, a: 2500, state: 'printing' });
  });

  it('takes new hours during the print, without a restart', async () => {
    const change = await setNight(STOCK, PACK, { hours: `${later}=silent` }, { now: printerClock() });
    expect(change).toMatchObject({ restarted: false, written: ['hush.cfg'], backup: null });
    expect(change.status).toMatchObject({ mode: 'off', hours: `${later}=silent`, next: { at: clockOf(printerMinute + 120), level: 'silent' } });
    expect(await limits(STOCK)).toEqual({ v: 500, a: 10000, state: 'printing' });
    // Two spans that both cover this moment, for this day of the week only: the quieter one holds.
    const back = await setNight(STOCK, PACK, { hours: `${around}=evening ${dayName(-60)} ${around}=evening ${around}=silent` }, { now: printerClock() });
    expect(back.restarted).toBe(false);
    expect(await limits(STOCK)).toEqual({ v: 170, a: 1200, state: 'printing' });
  });

  it('takes limits of its owner and puts the light out, during the same print', async () => {
    await expect(setNight(STOCK, PACK, { hours: `${around}=own` })).rejects.toThrow(/this printer has none yet/);
    expect(await limits(STOCK)).toEqual({ v: 170, a: 1200, state: 'printing' });
    const light = async (): Promise<unknown> => (await queryObjects(STOCK, ['led cavity_led']))['led cavity_led']?.['color_data'];
    await runCommand(STOCK, 'SET_LED LED=cavity_led WHITE=0.75');
    const own = { base: 'evening', velocity: 260, accel: 3100 } as const;
    const change = await setNight(STOCK, PACK, { hours: `${around}=own`, own, lightOff: true }, { now: printerClock() });
    expect(change).toMatchObject({ restarted: false, status: { hours: `${around}=own`, own, lightOff: true, level: 'own' } });
    await until('own limits', async () => ((await limits(STOCK)).v === 260 ? true : null));
    expect(await limits(STOCK)).toEqual({ v: 260, a: 3100, state: 'printing' });
    expect(await light()).toEqual([[0, 0, 0, 0]]);
    // Other numbers alone: the hours and the light stay as they are.
    await setNight(STOCK, PACK, { own: { ...own, accel: 2100 } }, { now: printerClock() });
    await until('other limits', async () => ((await limits(STOCK)).a === 2100 ? true : null));
    expect(settingsIn((await readConfig(STOCK, 'hush.cfg')) as string)).toEqual({ hours: `${around}=own`, own: { ...own, accel: 2100 }, lightOff: true, clockOffset: 0 });
    expect(await light()).toEqual([[0, 0, 0, 0]]);
    await runCommand(STOCK, 'HUSH_OFF');
    expect(await light()).toEqual([[0, 0, 0, 0.75]]);
    await setNight(STOCK, PACK, { hours: `${around}=evening ${dayName(-60)} ${around}=evening ${around}=silent`, own: null, lightOff: false }, { now: printerClock() });
    expect(await limits(STOCK)).toEqual({ v: 170, a: 1200, state: 'printing' });
    await cancelPrint(STOCK);
    await until('stock limits', async () => ((await limits(STOCK)).v === 500 ? true : null));
    expect((await nightStatus(STOCK)).mode).toBe('armed');
  });

  it('still knows the hours after a restart', async () => {
    expect(await restartAndWait(STOCK)).toBeNull();
    await ready(STOCK);
    const status = await until('armed', async () => {
      const s = await nightStatus(STOCK);
      return s.mode === 'armed' ? s : null;
    });
    expect(status.hours).toBe(`${around}=evening ${dayName(-60).toLowerCase()} ${around}=evening,${around}=silent`);
    expect(status.level).toBe('silent');
  });

  it('corrects a clock on another time zone, and keeps the correction', async () => {
    // Sixteen hours: the owner's clock then shows another day as well.
    const change = await setNight(STOCK, PACK, { hours: around }, { now: printerClock(-960) });
    expect(Math.abs(change.clockCorrected + 960)).toBeLessThanOrEqual(3);
    expect(settingsIn((await readConfig(STOCK, 'hush.cfg')) as string)?.clockOffset).toBe(change.clockCorrected);
    expect(change.status).toMatchObject({ mode: 'off' });
    expect(await restartAndWait(STOCK)).toBeNull();
    await ready(STOCK);
    await wait(1500);
    const clock = (await nightStatus(STOCK)).clock as string;
    const expected = [-961, -960, -959, -958, -957].map((ahead) => `${dayName(ahead)} ${clockOf(printerMinute + ahead)}`);
    expect(expected).toContain(clock);
  });

  it('is byte for byte the printer it was after Hush is taken off', async () => {
    const { removed } = await removeNight(STOCK);
    expect(removed).toEqual(['the include line in printer.cfg', 'hush.cfg']);
    expect(await readConfig(STOCK, 'printer.cfg')).toBe(original);
    expect(await readConfig(STOCK, 'hush.cfg')).toBeNull();
    expect((await printerInfo(STOCK)).state).toBe('ready');
    expect((await nightStatus(STOCK)).installed).toBe(false);
    expect(await removeNight(STOCK)).toEqual({ removed: [] });
    await deleteConfig(STOCK, 'printer.cfg.before-hush');
  });
});

describe('a printer on the Extended Firmware', () => {
  it('gets one file in the folder that survives updates, and no edit to printer.cfg', async () => {
    const original = await readConfig(EXTENDED, 'printer.cfg');
    const change = await setNight(EXTENDED, PACK, { hours: `${around}=evening` }, { now: printerClock() });
    expect(change).toMatchObject({ layout: 'extended', written: ['extended/klipper/hush.cfg'], backup: null, restarted: true });
    expect(change.status).toMatchObject({ mode: 'armed', level: 'evening' });
    expect(await readConfig(EXTENDED, 'printer.cfg')).toBe(original);
  });

  it('reads the hours of an older pack, replaces it and keeps the old file beside it', async () => {
    // The parts of the hush.cfg of version 0.3 that this package reads.
    const old = [
      '[gcode_macro _HUSH_SETTINGS]',
      ...["night_start: '22:00'", "night_end: '07:00'", "night_level: 'silent'", 'clock_offset: 45'].map((line) => `variable_${line}`),
      'gcode:',
      '[gcode_macro _HUSH]',
      "variable_mode: 'off'",
      "variable_level: 'night'",
      'gcode:',
      '[gcode_macro _HUSH_NIGHT]',
      ...['start: 1320', 'end: 420', "level: 'silent'", 'minute: 720'].map((line) => `variable_${line}`),
      'gcode:',
      '',
    ].join('\n');
    await writeConfig(EXTENDED, 'extended/klipper/hush.cfg', old);
    expect(await restartAndWait(EXTENDED)).toBeNull();
    await ready(EXTENDED);
    expect(await nightStatus(EXTENDED)).toMatchObject({ installed: true, outdated: true, hours: '22:00-07:00=silent', clock: '12:00' });
    expect(settingsIn(old)).toEqual({ ...NO_SETTINGS, hours: '22:00-07:00=silent', clockOffset: 45 });
    const change = await setNight(EXTENDED, PACK, { hours: null }, { now: printerClock(45) });
    expect(change).toMatchObject({ old: 'extended/klipper/hush.cfg.old', restarted: true, clockCorrected: 0, status: { installed: true, outdated: false, hours: null, mode: 'off' } });
    expect(await readConfig(EXTENDED, 'extended/klipper/hush.cfg.old')).toBe(old);
    expect(await runCommand(EXTENDED, 'HUSH_NIGHT')).toContain('Hush: no night hours are set. HUSH_NIGHT START=22:00 END=07:00 sets them.');
  });

  it('keeps what the owner edited by hand, without a restart', async () => {
    const edited = ((await readConfig(EXTENDED, 'extended/klipper/hush.cfg')) as string).replace('variable_keep: False', 'variable_keep: True');
    await writeConfig(EXTENDED, 'extended/klipper/hush.cfg', edited);
    expect(await setNight(EXTENDED, PACK, { hours: later }, { now: printerClock(45) })).toMatchObject({ restarted: false, old: null });
    expect(await readConfig(EXTENDED, 'extended/klipper/hush.cfg')).toContain('\nvariable_keep: True\n');
  });

  it('does not answer like a printer when it is none', async () => {
    await expect(nightStatus('http://127.0.0.1:1')).rejects.toBeInstanceOf(PrinterError);
  });
});
