import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  PrinterError,
  clockOf,
  deleteConfig,
  nightStatus,
  printerInfo,
  queryObjects,
  readConfig,
  removeNight,
  restartKlipper,
  runCommand,
  setNight,
  settingsIn,
  uploadGcode,
  writeConfig,
} from '../../src/index.js';

/**
 * Night hours, end to end: Snapmaker's Klipper and Moonraker running live in Docker (see
 * test/live-rig/Dockerfile), the shipped fluidd.cfg and moonraker.conf, the real hush.cfg and the
 * real clock. The printers are started by test/live-rig/run.sh. What is missing is the machine.
 */
const STOCK = 'http://127.0.0.1:17225';
const LOCKED = 'http://127.0.0.1:17226';
const EXTENDED = 'http://127.0.0.1:17227';
const PACK = readFileSync(new URL('../../../../firmware/hush.cfg', import.meta.url), 'utf8');

const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

async function until<T>(what: string, ask: () => Promise<T | null>): Promise<T> {
  for (let i = 0; i < 120; i++) {
    const got = await ask().catch(() => null);
    if (got !== null) return got;
    await wait(250);
  }
  throw new Error(`Never happened: ${what}`);
}

/** Klipper is ready a moment before Moonraker has taken note of it, and Moonraker starts no print until it has. */
const ready = (base: string) =>
  until('ready', async () => {
    const { result } = (await (await fetch(`${base}/server/info`)).json()) as { result: { klippy_state: string } };
    return result.klippy_state === 'ready' ? true : null;
  });

async function limits(base: string): Promise<{ v: number; a: number; state: string }> {
  const got = await queryObjects(base, ['toolhead', 'print_stats']);
  return { v: Number(got['toolhead']?.['max_velocity']), a: Number(got['toolhead']?.['max_accel']), state: String(got['print_stats']?.['state']) };
}

/** The printer's own clock, as minutes after midnight. Its time zone is the container's, not this computer's. */
let printerMinute = 0;
const printerClock = (ahead = 0) => (): Date => {
  const now = new Date();
  now.setHours(0, printerMinute + ahead, 0, 0);
  return now;
};
/** Night hours that cover the printer's "now", or start two hours from it. */
const around = { start: '', end: '' };
const later = { start: '', end: '' };

const PRINT = [
  'G1 X10 Y10 F6000',
  'SET_PRINT_STATS_INFO TOTAL_LAYER=400 CURRENT_LAYER=0',
  'G4 P4000',
  ...Array.from({ length: 400 }, (_, i) => [
    `SET_PRINT_STATS_INFO CURRENT_LAYER=${i + 1}`,
    'SET_VELOCITY_LIMIT ACCEL=10000',
    `G1 X${i % 2 ? 10 : 200} F30000`,
    'G4 P100',
  ]).flat(),
].join('\n');

async function startPrint(base: string): Promise<void> {
  await ready(base);
  await uploadGcode(base, new Blob([PRINT]), 'rig.gcode');
  const answer = await fetch(`${base}/printer/print/start?filename=rig.gcode`, { method: 'POST' });
  // Snapmaker's Moonraker refuses a print with status 200 and the reason in the body.
  const { result } = (await answer.json()) as { result?: unknown };
  if (result !== 'ok') throw new Error(`The print was refused: ${JSON.stringify(result)}`);
  await until('printing', async () => ((await limits(base)).state === 'printing' ? true : null));
}

async function cancelPrint(base: string): Promise<void> {
  await fetch(`${base}/printer/print/cancel`, { method: 'POST' });
  await until('cancelled', async () => ((await limits(base)).state === 'cancelled' ? true : null));
}

beforeAll(async () => {
  await Promise.all([STOCK, LOCKED, EXTENDED].map(ready));
  const date = (await fetch(`${STOCK}/server/info`)).headers.get('date');
  // The containers run on UTC, so the Date header is their wall clock.
  const utc = new Date(date as string);
  printerMinute = utc.getUTCHours() * 60 + utc.getUTCMinutes();
  around.start = clockOf(printerMinute - 60);
  around.end = clockOf(printerMinute + 240);
  later.start = clockOf(printerMinute + 120);
  later.end = clockOf(printerMinute + 240);
});

describe('a printer with Advanced Mode off', () => {
  it('is told what to switch on, and is left alone', async () => {
    const before = await readConfig(LOCKED, 'printer.cfg');
    await expect(setNight(LOCKED, PACK, { ...around, level: 'night' })).rejects.toThrow(/Advanced Mode/);
    expect(await readConfig(LOCKED, 'hush.cfg')).toBeNull();
    expect(await readConfig(LOCKED, 'printer.cfg')).toBe(before);
  });
});

describe('a printer on stock firmware', () => {
  let original = '';

  it('is not restarted in the middle of a print', async () => {
    original = (await readConfig(STOCK, 'printer.cfg')) as string;
    await startPrint(STOCK);
    await expect(setNight(STOCK, PACK, { ...around, level: 'night' })).rejects.toThrow(/printing/);
    expect((await limits(STOCK)).state).toBe('printing');
    expect(await readConfig(STOCK, 'hush.cfg')).toBeNull();
    await cancelPrint(STOCK);
  });

  it('goes back to exactly what it was when Klipper refuses the file', async () => {
    const broken = PACK.replace('[gcode_macro HUSH_OFF]', '[gcode_macro HUSH_OFF]\nrename_existing: NO_SUCH_COMMAND');
    const steps: string[] = [];
    const attempt = setNight(STOCK, broken, { ...around, level: 'night' }, { onStep: (s) => steps.push(s) });
    await expect(attempt).rejects.toThrow(/every file was put back and the printer is ready again\. Klipper said: Existing command 'HUSH_OFF' not found/);
    expect((await printerInfo(STOCK)).state).toBe('ready');
    expect(await readConfig(STOCK, 'printer.cfg')).toBe(original);
    expect(await readConfig(STOCK, 'hush.cfg')).toBeNull();
    expect(steps.join('. ')).toMatch(/Putting everything back/);
  });

  it('gets the macros, one include line, a backup and the night hours', async () => {
    const change = await setNight(STOCK, PACK, { ...around, level: 'night' }, { now: printerClock() });
    expect(change).toMatchObject({ layout: 'stock', written: ['hush.cfg', 'printer.cfg'], backup: 'printer.cfg.before-hush', restarted: true, clockCorrected: 0 });
    expect(change.status).toMatchObject({ installed: true, night: { ...around, level: 'night' }, mode: 'armed', level: 'night', skipped: false });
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
    const change = await setNight(STOCK, PACK, { ...later, level: 'silent' }, { now: printerClock() });
    expect(change).toMatchObject({ restarted: false, written: ['hush.cfg'], backup: null });
    expect(change.status).toMatchObject({ mode: 'off', night: { ...later, level: 'silent' } });
    expect(await limits(STOCK)).toEqual({ v: 500, a: 10000, state: 'printing' });
    const back = await setNight(STOCK, PACK, { ...around, level: 'silent' }, { now: printerClock() });
    expect(back.restarted).toBe(false);
    expect(await limits(STOCK)).toEqual({ v: 170, a: 1200, state: 'printing' });
    await cancelPrint(STOCK);
    await until('stock limits', async () => ((await limits(STOCK)).v === 500 ? true : null));
    expect((await nightStatus(STOCK)).mode).toBe('armed');
  });

  it('still knows the hours after a restart', async () => {
    await restartKlipper(STOCK);
    await ready(STOCK);
    const status = await until('armed', async () => {
      const s = await nightStatus(STOCK);
      return s.mode === 'armed' ? s : null;
    });
    expect(status.night).toEqual({ ...around, level: 'silent' });
  });

  it('corrects a clock on another time zone, and keeps the correction', async () => {
    const change = await setNight(STOCK, PACK, { ...around, level: 'night' }, { now: printerClock(330) });
    expect(Math.abs(change.clockCorrected - 330)).toBeLessThanOrEqual(3);
    expect(settingsIn((await readConfig(STOCK, 'hush.cfg')) as string)?.clockOffset).toBe(change.clockCorrected);
    expect(change.status).toMatchObject({ mode: 'off' });
    await restartKlipper(STOCK);
    await ready(STOCK);
    await wait(1500);
    const clock = (await nightStatus(STOCK)).clock as string;
    const expected = [329, 330, 331, 332, 333].map((ahead) => clockOf(printerMinute + ahead));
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
    const change = await setNight(EXTENDED, PACK, { ...around, level: 'evening' }, { now: printerClock() });
    expect(change).toMatchObject({ layout: 'extended', written: ['extended/klipper/hush.cfg'], backup: null, restarted: true });
    expect(change.status).toMatchObject({ mode: 'armed', level: 'evening' });
    expect(await readConfig(EXTENDED, 'printer.cfg')).toBe(original);
  });

  it('replaces an older pack and keeps the old file beside it', async () => {
    const old = '# an older hush.cfg\n[gcode_macro HUSH]\ngcode:\n    M118 old\n';
    await writeConfig(EXTENDED, 'extended/klipper/hush.cfg', old);
    await restartKlipper(EXTENDED);
    await ready(EXTENDED);
    const change = await setNight(EXTENDED, PACK, null, { now: printerClock() });
    expect(change.status).toMatchObject({ installed: true, night: null, mode: 'off' });
    expect(await readConfig(EXTENDED, 'extended/klipper/hush.cfg.old')).toBe(old);
    expect(await runCommand(EXTENDED, 'HUSH_NIGHT')).toContain('Hush: no night hours are set. HUSH_NIGHT START=22:00 END=07:00 sets them.');
  });

  it('does not answer like a printer when it is none', async () => {
    await expect(nightStatus('http://127.0.0.1:1')).rejects.toBeInstanceOf(PrinterError);
  });
});
