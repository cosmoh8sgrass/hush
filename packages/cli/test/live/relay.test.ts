import type { ChildProcess } from 'node:child_process';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { runCommand } from '@u1-hush/printer';
import { cancelPrint, limits, printer, ready, startPrint, until } from '../../../printer/test/live/rig.js';
import { hush, hushProcess } from '../run.js';

/** The page that OrcaSlicer shows as its Device tab, in front of a live printer from packages/printer/test/live-rig. */
const PRINTER = printer('trial');

let child: ChildProcess;
let url = '';
beforeAll(async () => {
  await ready(PRINTER);
  child = hushProcess(['relay', '--printer', PRINTER, '--port', '0', '--no-settings', '--level', 'silent']);
  url = await new Promise<string>((resolve, reject) => {
    child.stdout?.on('data', (part: Buffer) => {
      const found = /Hostname (http:\/\/127\.0\.0\.1:\d+)/.exec(part.toString());
      if (found) resolve(found[1] as string);
    });
    child.once('exit', () => reject(new Error('the relay ended')));
  });
});
afterAll(() => void child.kill());

interface Parts {
  now: string;
  passed: string;
}

/** What the page's own script asks. Without `press` it only looks. */
async function panel(press?: string): Promise<Parts> {
  const mark = { 'X-Hush-Page': '1' };
  const answer = await fetch(`${url}/hush/panel`, press === undefined ? { headers: mark } : { method: 'POST', headers: { ...mark, Origin: url }, body: JSON.stringify({ press }) });
  expect(answer.status).toBe(200);
  return (await answer.json()) as Parts;
}

it('switches the running print from the page, and shows what the printer then does', async () => {
  expect((await panel()).now).toContain('Hush is not on this printer yet');
  hush(['night', '22:00-07:00', '--printer', PRINTER]);
  hush(['night', 'off', '--printer', PRINTER]);
  await startPrint(PRINTER);
  await until('the body of the print', async () => ((await panel()).now.includes('layer 1 of 400') ? true : null));

  const on = await panel('silent');
  expect(on.now).toMatch(/Quiet mode is (on|waiting), at Silent/);
  await until('quiet', async () => ((await limits(PRINTER)).v === 170 ? true : null));
  const quiet = (await panel()).now;
  expect(quiet).toContain('Quiet mode is on, at Silent');
  expect(quiet).toMatch(/data-press="silent" aria-pressed="true"/);
  expect(quiet).toContain('Printing: rig.gcode, layer');
  expect(quiet).toContain('the print asked for 500&nbsp;mm/s');

  expect((await panel('off')).now).toContain('Quiet mode is off');
  expect(await limits(PRINTER)).toMatchObject({ v: 500, state: 'printing' });
  await cancelPrint(PRINTER);
});

it('offers full speed again after a cancelled quiet print', async () => {
  await runCommand(PRINTER, 'SET_VELOCITY_LIMIT VELOCITY=200 ACCEL=2500');
  expect((await panel()).now).toContain('The next print would start slowed down.');
  expect((await panel('reset')).now).not.toContain('slowed down');
  expect(await limits(PRINTER)).toMatchObject({ v: 500, a: 20000 });
});

it('hands the slicer what the printer says is loaded, and only lets it look', async () => {
  // What "Sync filaments" of OrcaSlicer 2.4.2 asks its print host (SnapmakerPrinterAgent.cpp).
  const question = '/printer/objects/query?print_task_config&filament_detect&toolhead=max_velocity';
  const [through, straight] = await Promise.all([url, PRINTER].map(async (base) => ((await (await fetch(`${base}${question}`)).json()) as { result: { status: unknown } }).result.status));
  expect(through).toEqual(straight);
  expect(through).toMatchObject({ print_task_config: {}, filament_detect: {}, toolhead: { max_velocity: 500 } });
  expect((await fetch(`${url}/printer/gcode/script?script=M112`, { method: 'POST' })).status).toBe(404);
  expect((await fetch(`${url}/printer/objects/query`, { method: 'POST', body: '{}' })).status).toBe(404);
});
