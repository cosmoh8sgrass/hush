import type { ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer, request } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { unhush } from '@u1-hush/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fixture, hush, hushProcess, library, same } from './run.js';

/**
 * `hush relay` between a slicer and a printer. The slicer's side sends what OrcaSlicer 2.4.2 sends
 * (its OctoPrint.cpp and Moonraker.cpp); the printer's side is a small stand-in that keeps what it
 * gets. test/rig/relay.test.ts runs the same against Snapmaker's own Moonraker.
 */
interface Got {
  name: string;
  folder: string;
  bytes: Uint8Array;
}

class Printer {
  readonly files: Got[] = [];
  readonly started: string[] = [];
  /** Set to have it turn a start down the way Snapmaker's Moonraker does: status 200, with the refusal inside. */
  busy = false;
  private readonly server: Server = createServer((request, response) => {
    void this.answer(request).then(([status, body]) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body)));
  });

  private async answer(request: IncomingMessage): Promise<[number, unknown]> {
    const parts: Buffer[] = [];
    for await (const part of request) parts.push(part as Buffer);
    const body = Buffer.concat(parts);
    if (request.url === '/server/info') return [200, { result: { klippy_state: 'ready' } }];
    if (request.url === '/server/files/upload') {
      const form = await new Response(new Uint8Array(body), { headers: { 'Content-Type': request.headers['content-type'] ?? '' } }).formData();
      if (form.has('print')) return [400, { error: { message: 'an upload must not carry a start' } }];
      const file = form.get('file') as File;
      const folder = String(form.get('path') ?? '');
      this.files.push({ name: file.name, folder, bytes: new Uint8Array(await file.arrayBuffer()) });
      return [201, { item: { path: folder === '' ? file.name : `${folder}/${file.name}`, root: 'gcodes', size: file.size }, print_started: false }];
    }
    if (request.url === '/printer/print/start') {
      if (this.busy) return [200, { result: { state: 'error', message: 'Printer is not ready to start a new print job.' } }];
      this.started.push((JSON.parse(body.toString()) as { filename: string }).filename);
      return [200, { result: 'ok' }];
    }
    return [404, { error: { message: 'Not Found' } }];
  }

  async open(): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    return `127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  close(): void {
    this.server.close();
    this.server.closeAllConnections();
  }
}

interface Relay {
  url: string;
  child: ChildProcess;
}

async function relay(printer: string, ...options: string[]): Promise<Relay> {
  const child = hushProcess(['relay', '--printer', printer, '--port', '0', ...options]);
  const url = await new Promise<string>((resolve, reject) => {
    let text = '';
    const listen = (part: Buffer): void => {
      text += part.toString();
      const found = /Hostname (http:\/\/127\.0\.0\.1:\d+)/.exec(text);
      if (found) resolve(found[1] as string);
    };
    child.stdout?.on('data', listen);
    child.stderr?.on('data', listen);
    child.once('exit', () => reject(new Error(`the relay ended: ${text}`)));
  });
  return { url, child };
}

/** What OctoPrint.cpp posts: `print`, `path`, a plate for a package, and the file. */
function octoprint(url: string, name: string, bytes: Uint8Array, fields: Record<string, string> = {}, headers: Record<string, string> = {}): Promise<Response> {
  const form = new FormData();
  for (const [key, value] of Object.entries({ print: 'false', path: '', ...fields })) form.append(key, value);
  form.append('file', new Blob([bytes.slice()]), name);
  return fetch(`${url}/api/files/local`, { method: 'POST', body: form, headers: { 'X-Api-Key': '', ...headers } });
}

const box = fixture('box-1t-pla.gcode');
const printer = new Printer();
let one: Relay;
let shy: Relay;
beforeAll(async () => {
  const address = await printer.open();
  [one, shy] = await Promise.all([relay(address, '--level', 'silent'), relay(address, '--no-start')]);
}, 30_000);
afterAll(() => {
  one.child.kill();
  shy.child.kill();
  printer.close();
});

describe('hush relay', () => {
  it('answers the test button of both host types', async () => {
    const version = (await (await fetch(`${one.url}/api/version`)).json()) as { api: string; text: string };
    expect(version.api).toBe('0.1');
    expect(version.text.startsWith('OctoPrint')).toBe(true);
    const info = (await (await fetch(`${one.url}/server/info`)).json()) as { result: { klippy_state: string } };
    expect(info.result.klippy_state).toBe('ready');
    const roots = (await (await fetch(`${one.url}/server/files/roots`)).json()) as { result: Array<{ name: string; permissions: string }> };
    expect(roots.result).toMatchObject([{ name: 'gcodes', permissions: 'rw' }]);
  });

  it('Octo/Klipper: the printer gets the quiet print, in the folder asked for, and nothing starts', async () => {
    const answer = await octoprint(one.url, 'box.gcode', box, { path: 'night' });
    expect(answer.status).toBe(201);
    const got = printer.files.at(-1) as Got;
    expect(got).toMatchObject({ name: 'box_hush.gcode', folder: 'night' });
    // The start time is the moment of the upload, so the marks differ by a clock and the print does not.
    expect(got.bytes.length).toBeGreaterThan(box.length);
    expect(same(unhush(got.bytes), box)).toBe(true);
    expect(new TextDecoder().decode(got.bytes.subarray(0, 4000))).toMatch(/silent/i);
    expect(printer.started).toEqual([]);
  });

  it('a start is passed on when the slicer asks, and the printer says no in its own words', async () => {
    expect((await octoprint(one.url, 'go.gcode', box, { print: 'true' })).status).toBe(201);
    expect(printer.started.splice(0)).toEqual(['go_hush.gcode']);
    printer.busy = true;
    const refused = await octoprint(one.url, 'go.gcode', box, { print: 'true' });
    printer.busy = false;
    expect(refused.status).toBe(409);
    expect(await refused.text()).toBe('go_hush.gcode is on the printer, but it did not start. The printer did not start it: Printer is not ready to start a new print job.');
    expect((await octoprint(shy.url, 'shy.gcode', box, { print: 'true' })).status).toBe(201);
    expect(printer.files.at(-1)?.name).toBe('shy_hush.gcode');
    expect(printer.started).toEqual([]);
  });

  it('Moonraker: the plate the slicer names goes out as G-code, and only a file that came through can be started', async () => {
    const name = 'box-1t-pla.gcode.3mf';
    const form = new FormData();
    form.append('root', 'gcodes');
    form.append('plateindex', '1');
    form.append('file', new Blob([fixture(name).slice()]), name);
    const answer = await fetch(`${one.url}/server/files/upload`, { method: 'POST', body: form });
    expect(answer.status).toBe(201);
    const { result } = (await answer.json()) as { result: { item: { path: string } } };
    expect(result.item.path).toBe('box-1t-pla_hush_plate_1.gcode');
    const sliced = library(fixture(name), name, { level: 'silent' }).results[0]?.output as Uint8Array;
    expect(same(unhush((printer.files.at(-1) as Got).bytes), unhush(sliced))).toBe(true);

    const start = (filename: string): Promise<Response> =>
      fetch(`${one.url}/printer/print/start`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ filename }) });
    expect((await start('something-else.gcode')).status).toBe(404);
    expect(printer.started).toEqual([]);
    expect((await start(result.item.path)).status).toBe(200);
    expect(printer.started.splice(0)).toEqual(['box-1t-pla_hush_plate_1.gcode']);
  });

  it('a file Hush cannot use does not reach the printer, and the slicer shows why', async () => {
    const before = printer.files.length;
    const answer = await octoprint(one.url, 'broken.gcode', new TextEncoder().encode('hello'));
    expect(answer.status).toBe(422);
    expect(await answer.text()).toMatch(/^Hush did not pass broken\.gcode on\. This does not look like a sliced print/);
    expect(printer.files).toHaveLength(before);
  });

  it('a web page cannot use it, and a name with folders in it stays inside', async () => {
    const before = printer.files.length;
    // Large, so it is still on its way when the relay has made up its mind: the reason must arrive all the same.
    const large = new Uint8Array(40 * 1024 * 1024);
    for (let i = 0; i < 3; i++) expect((await octoprint(one.url, 'box.gcode', large, {}, { Origin: 'https://example.com' })).status).toBe(403);
    expect(printer.files).toHaveLength(before);
    expect((await octoprint(one.url, 'box.gcode', box, { path: '../../config' })).status).toBe(201);
    expect(printer.files.at(-1)).toMatchObject({ name: 'box_hush.gcode', folder: 'config' });
  });

  it('the page shows what was passed on, with names as text', async () => {
    await octoprint(one.url, '<b>x.gcode', box);
    const html = await (await fetch(one.url)).text();
    expect(html).toContain('&#60;b&#62;x.gcode');
    expect(html).not.toContain('<b>x');
  });

  it('its buttons are for its own page only', async () => {
    const press = (headers: Record<string, string>): Promise<Response> => fetch(`${one.url}/hush/panel`, { method: 'POST', headers, body: '{"press":"silent"}' });
    const mark = { 'X-Hush-Page': '1' };
    // A page elsewhere cannot add the mark; one that could would still carry its own origin.
    expect((await press({ Origin: 'https://example.com' })).status).toBe(403);
    expect((await press({ ...mark, Origin: 'https://example.com' })).status).toBe(403);
    expect((await fetch(`${one.url}/hush/panel`, { method: 'OPTIONS', headers: { Origin: 'https://example.com', 'Access-Control-Request-Headers': 'x-hush-page' } })).status).toBe(404);
    // And a button it does not have changes nothing.
    expect((await fetch(`${one.url}/hush/panel`, { method: 'POST', headers: { ...mark, Origin: one.url }, body: '{"press":"M112"}' })).status).toBe(400);
  });

  it('the page lets only its own script run, and asks only the relay', async () => {
    const html = await (await fetch(one.url)).text();
    const script = /<script>([\s\S]*)<\/script>/.exec(html)?.[1] as string;
    const hash = createHash('sha256').update(script).digest('base64');
    expect(/Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1]).toBe(`default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'sha256-${hash}'; connect-src 'self'`);
  });

  it('no other page can show it in a frame', async () => {
    expect((await fetch(one.url)).headers.get('x-frame-options')).toBe('DENY');
  });

  it('an upload larger than the memory it may take is turned away before it is read', async () => {
    const { hostname, port } = new URL(one.url);
    const sent = request({ hostname, port, path: '/api/files/local', method: 'POST', headers: { 'Content-Type': 'multipart/form-data; boundary=x', 'Content-Length': 3 * 1024 ** 3 } });
    sent.on('error', () => undefined);
    sent.write('--x');
    // The sender is answered when it has finished, which this one never does. The page has the reason at once.
    await vi.waitFor(async () => expect(await (await fetch(one.url)).text()).toContain('takes files of up to 1 GB'), 5000);
    sent.destroy();
  });

  it('says what is missing', () => {
    expect(hush(['relay'])).toMatchObject({ code: 2, stderr: expect.stringContaining('hush find') as string });
    expect(hush(['relay', '--printer', '127.0.0.1:1', '--level', 'loud']).code).toBe(2);
  });
});
