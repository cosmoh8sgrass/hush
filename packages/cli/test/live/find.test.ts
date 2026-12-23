import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { printer, ready } from '../../../printer/test/live/rig.js';
import { cleanWorkDirs, hushProcess, workDir } from '../run.js';
import type { Run } from '../run.js';

/** `hush find` among the loopback addresses, where run.sh has put one of its printers. Never in a real network. */
const ALONE = process.env['HUSH_LIVE_ALONE'] ?? '127.0.0.77';
const [, , , last = '0'] = ALONE.split('.');
const NEIGHBOUR = ALONE.replace(/\d+$/, String(Number(last) + 1));
const RANGE = `${ALONE}/27`;

/** What the Moonraker that is not Snapmaker's answers: `system_info` without a `product_info`, as in its machine.py. */
const other: Server = createServer((request, response) => {
  const result = request.url === '/server/info' ? { klippy_state: 'ready' } : request.url === '/machine/system_info' ? { system_info: { distribution: { name: 'Debian' } } } : null;
  response.writeHead(result === null ? 404 : 200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result === null ? { error: {} } : { result }));
});

/** Not the `hush` of the other tests, which would keep the neighbour in this process from answering. */
async function hush(args: string[], config: string): Promise<Run> {
  const proc = hushProcess(args, undefined, { HUSH_CONFIG: config });
  const run: Run = { code: null, stdout: '', stderr: '' };
  proc.stdout?.on('data', (part) => (run.stdout += part));
  proc.stderr?.on('data', (part) => (run.stderr += part));
  run.code = await new Promise((done) => proc.on('close', done));
  return run;
}

beforeAll(async () => {
  await ready(printer('prints'));
  await new Promise<void>((done, fail) => other.once('error', fail).listen(7125, NEIGHBOUR, done));
});
afterAll(() => {
  other.close();
  cleanWorkDirs();
});

it('finds the U1 among the addresses, tells it from another printer, and keeps it when asked to', async () => {
  // The name its owner gives it on the touchscreen: machine.py, _handle_set_device_name.
  await fetch(`${printer('prints')}/machine/set_device_name?name=${encodeURIComponent('Bedroom U1')}`, { method: 'POST' });
  const config = join(workDir(), 'settings.json');
  const find = (...args: string[]) => hush(['find', '--network', RANGE, ...args], config);

  expect(JSON.parse((await find('--json')).stdout)).toMatchObject({
    found: [
      { address: ALONE, u1: true, name: 'Bedroom U1', state: 'ready' },
      { address: NEIGHBOUR, u1: false, name: null, state: 'ready' },
    ],
    saved: [],
  });
  // Nobody is here to ask, so nothing is kept without the option.
  expect(await find()).toMatchObject({ code: 0, stdout: expect.stringMatching(/To keep it: hush find --save\n$/) });
  expect(() => readFileSync(config)).toThrow();
  expect(await find('--save')).toMatchObject({ code: 0, stderr: '', stdout: expect.stringContaining(`printer is now ${ALONE}.`) });
  expect(JSON.parse(readFileSync(config, 'utf8'))).toEqual({ printer: ALONE });
  expect((await hush(['status'], config)).stdout).toContain('Nothing is printing.');

  expect(await hush(['find', '--network', `${NEIGHBOUR}/32`], config)).toMatchObject({ code: 1, stdout: expect.stringContaining(`Other printers with Klipper: ${NEIGHBOUR}.`) });
});
