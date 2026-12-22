import type { ChildProcess } from 'node:child_process';
import { unhush } from '@u1-hush/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixture, hushProcess, same } from '../run.js';

/** `hush relay` in front of Snapmaker's own Moonraker fork, started by test/moonraker-rig/run.sh. There is no Klipper behind it. */
const RIG = process.env['HUSH_RIG_URL'];
if (RIG === undefined || RIG === '') throw new Error('HUSH_RIG_URL is not set. Run these tests with "pnpm test:rig".');

let child: ChildProcess;
let url = '';
beforeAll(async () => {
  child = hushProcess(['relay', '--printer', RIG, '--port', '0']);
  url = await new Promise<string>((resolve, reject) => {
    child.stdout?.on('data', (part: Buffer) => {
      const found = /Hostname (http:\/\/127\.0\.0\.1:\d+)/.exec(part.toString());
      if (found) resolve(found[1] as string);
    });
    child.once('exit', () => reject(new Error('the relay ended')));
  });
}, 30_000);
afterAll(() => void child.kill());

function send(name: string, print: boolean): Promise<Response> {
  const form = new FormData();
  form.append('print', String(print));
  form.append('path', 'relayed');
  form.append('file', new Blob([fixture(name).slice()]), name);
  return fetch(`${url}/api/files/local`, { method: 'POST', body: form });
}

describe('hush relay, against Snapmaker Moonraker', () => {
  it('the quiet print is stored in the folder asked for and is in the file list', async () => {
    expect((await send('box-1t-pla.gcode', false)).status).toBe(201);
    const stored = await fetch(`${RIG}/server/files/gcodes/relayed/box-1t-pla_hush.gcode`);
    expect(stored.status).toBe(200);
    expect(same(unhush(new Uint8Array(await stored.arrayBuffer())), fixture('box-1t-pla.gcode'))).toBe(true);
    const list = (await (await fetch(`${RIG}/server/files/list?root=gcodes`)).json()) as { result: Array<{ path: string }> };
    expect(list.result.map((item) => item.path)).toContain('relayed/box-1t-pla_hush.gcode');
  });

  it("a start goes to the printer itself, and its refusal comes back in Moonraker's words", async () => {
    const answer = await send('box-1t-pla.gcode.3mf', true);
    expect(answer.status).toBe(409);
    expect(await answer.text()).toMatch(/^relayed\/box-1t-pla_hush_plate_1\.gcode is on the printer, but it did not start\. The printer did not start it: Printer is not ready to start a new print job\./);
  });
});
