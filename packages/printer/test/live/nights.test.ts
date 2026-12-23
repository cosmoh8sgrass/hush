import { readFileSync } from 'node:fs';
import { beforeAll, expect, it } from 'vitest';
import { hush } from '@u1-hush/core';
import { clockOf, nightsBy, nightsSoFar, parseSchedule, setNight, uploadGcode, type NightPrint } from '../../src/index.js';
import { cancelPrint, printer, ready, until, wait } from './rig.js';

/** What the printer's record tells about the prints of the night, on Snapmaker's Klipper and Moonraker live in Docker. */
const PRINTER = printer('nights');
const PACK = readFileSync(new URL('../../../../firmware/hush.cfg', import.meta.url), 'utf8');

/** Quiet hours around now, so that the prints of this test ran in them. */
const minute = new Date().getHours() * 60 + new Date().getMinutes();
const NOW_HOURS = `${clockOf((minute + 1380) % 1440)}-${clockOf((minute + 120) % 1440)}`;
const around = parseSchedule(NOW_HOURS);

/** The heading a quiet print has. */
const sliced = new Uint8Array(readFileSync(new URL('../../../../fixtures/corpus/box-1t-pla.gcode', import.meta.url)));
const HEADING = Buffer.from(hush(sliced, { level: 'night' }).output).toString().split('\n').slice(0, 40).filter((line) => line.startsWith(';'));

async function print(path: string, heading: readonly string[], seconds = 4): Promise<void> {
  const [folder, name] = path.includes('/') ? [path.slice(0, path.lastIndexOf('/')), path.slice(path.lastIndexOf('/') + 1)] : ['', path];
  // Klipper takes in about two seconds of a file ahead, so a print is in the record that much shorter.
  await uploadGcode(PRINTER, new Blob([[...heading, 'M83', ...Array.from({ length: seconds * 10 }, () => 'G4 P100')].join('\n')]), name, folder);
  await fetch(`${PRINTER}/printer/print/start?filename=${encodeURIComponent(path)}`, { method: 'POST' });
  if (seconds > 10) return;
  await until(`${path} in the record`, async () => {
    const { result } = (await (await fetch(`${PRINTER}/server/history/list?limit=1`)).json()) as { result: { jobs: Array<{ filename: string; status: string }> } };
    return result.jobs[0]?.filename === path && result.jobs[0].status === 'completed' ? true : null;
  });
}
const look = (options = {}) => nightsSoFar(PRINTER, { leastSeconds: 0.5, ...options });
const kinds = (prints: readonly NightPrint[]) => prints.map(({ path, quiet, there }) => `${path}: ${quiet}${there ? '' : ', gone'}`);

beforeAll(() => ready(PRINTER));

it('tells what it can know of each print, and no more', async () => {
  expect(await look()).toMatchObject({ hours: null, prints: [], others: 0 });
  await print('lamps/quiet one.gcode', HEADING);
  await print('as sliced.gcode', []);
  // A copy from Hush that was tidied away, and one whose place another file has taken.
  await print('gone_hush.gcode', HEADING);
  await print('other_hush.gcode', HEADING);
  await fetch(`${PRINTER}/server/files/gcodes/gone_hush.gcode`, { method: 'DELETE' });
  await wait(1100);
  await uploadGcode(PRINTER, new Blob(['M83\nG4 P100\n']), 'other_hush.gcode');

  const nights = await look({ hours: around });
  expect(kinds(nights.prints)).toEqual(['other_hush.gcode: name, gone', 'gone_hush.gcode: name, gone', 'as sliced.gcode: unknown', 'lamps/quiet one.gcode: file']);
  expect(nights).toMatchObject({ ofPrinter: false, setSince: null, others: 0, clockAhead: 0 });
  const [first] = nights.prints.slice(-1) as [NightPrint];
  expect(nights.recordFrom).toBe(first.start);
  expect(first.status).toBe('completed');
  expect(first.nightSeconds).toBeGreaterThan(1);
  expect(first.nightSeconds).toBeLessThan(15);
  expect(nightsBy(nights.prints, 'name')).toEqual({ count: 2, seconds: (nights.prints[0] as NightPrint).nightSeconds + (nights.prints[1] as NightPrint).nightSeconds });

  // Hours that are far from now: the same prints, and none of them at night.
  const away = parseSchedule(`${clockOf((minute + 600) % 1440)}-${clockOf((minute + 700) % 1440)}`);
  expect(await look({ usual: away })).toMatchObject({ hours: away, prints: [], others: 4, brief: 0 });
  // And these hours, for a caller that leaves out what was over in a minute.
  expect(await look({ hours: around, leastSeconds: 60 })).toMatchObject({ prints: [], others: 0, brief: 4 });
});

it('counts a print under the night hours of the printer only from when they were set', async () => {
  await setNight(PRINTER, PACK, { hours: NOW_HOURS });
  await wait(1100);
  await print('after.gcode', []);
  const nights = await look();
  expect(nights).toMatchObject({ hours: around, ofPrinter: true });
  expect(kinds(nights.prints).slice(0, 2)).toEqual(['after.gcode: hours', 'other_hush.gcode: name, gone']);
  expect(nights.setSince).toBeLessThan((nights.prints[0] as NightPrint).start);
  expect(nights.setSince).toBeGreaterThan((nights.prints[1] as NightPrint).end);

  // Typed in the console, hours are not in the file: since when they hold is not known.
  await fetch(`${PRINTER}/printer/gcode/script?script=${encodeURIComponent('HUSH_NIGHT START=01:00 END=23:00')}`, { method: 'POST' });
  const typed = await look({ hours: around });
  expect(typed.setSince).toBeNull();
  expect(kinds(typed.prints)[0]).toBe('after.gcode: unknown');
});

it('counts a print that still runs up to now', async () => {
  await print('long one.gcode', [], 60);
  const seconds = async (): Promise<number> => {
    const [running] = (await look({ hours: around })).prints as [NightPrint];
    expect(running).toMatchObject({ path: 'long one.gcode', status: 'in_progress' });
    return running.nightSeconds;
  };
  await wait(2000);
  const before = await seconds();
  await wait(4000);
  const grown = (await seconds()) - before;
  // The printer notes its own time once a second.
  expect(grown).toBeGreaterThan(2.5);
  expect(grown).toBeLessThan(12);
  await cancelPrint(PRINTER);
});
