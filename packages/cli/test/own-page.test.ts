import { readFileSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseRange } from '../src/network.js';
import { answerOwnPage } from '../src/own-page.js';
import { cleanWorkDirs, workDir } from './run.js';

/** What `hush ui` answers its own page under /hush/. The page itself needs a web build and is tested with the release. */

let server: Server;
let port: number;
const config = join(workDir(), 'settings.json');

beforeAll(async () => {
  process.env['HUSH_CONFIG'] = config;
  server = createServer((incoming, response) => void answerOwnPage(incoming, response, new URL(incoming.url ?? '/', 'http://here').pathname, { ranges: () => [parseRange('127.0.0.80/28')] }));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => {
  delete process.env['HUSH_CONFIG'];
  server.close();
  cleanWorkDirs();
});

/** `fetch` would not send another Host or Origin. */
function ask(method: string, path: string, headers: Record<string, string> = {}, body = ''): Promise<{ status: number; json: Record<string, unknown> }> {
  return new Promise((done, fail) => {
    const sent = request({ host: '127.0.0.1', port, method, path, headers: { 'X-Hush-Page': '1', ...headers } }, (response) => {
      let text = '';
      response.on('data', (part) => (text += part));
      response.on('end', () => done({ status: response.statusCode ?? 0, json: JSON.parse(text) as Record<string, unknown> }));
    });
    sent.on('error', fail);
    sent.end(body);
  });
}

const keep = (name: string, address: string, headers?: Record<string, string>) => ask('POST', '/hush/printers', headers, JSON.stringify({ name, address }));
const saved = (): unknown => JSON.parse(readFileSync(config, 'utf8'));

describe('the page of hush ui', () => {
  it('reads the printers in the settings, and keeps a new one there without touching the rest', async () => {
    writeFileSync(config, JSON.stringify({ level: 'silent', printer: '192.168.1.50' }));
    expect((await ask('GET', '/hush/printers')).json).toEqual({ printers: [{ name: null, address: '192.168.1.50' }], usual: '192.168.1.50' });
    expect(await keep('Bedroom', '192.168.1.51')).toEqual({ status: 200, json: { printers: [{ name: null, address: '192.168.1.50' }, { name: 'bedroom', address: '192.168.1.51' }], usual: '192.168.1.50' } });
    expect(saved()).toEqual({ level: 'silent', printer: '192.168.1.50', 'printer.bedroom': '192.168.1.51' });
    // With two and no usual one, the page must not pick one by itself.
    writeFileSync(config, JSON.stringify({ 'printer.a': '10.0.0.1', 'printer.b': '10.0.0.2' }));
    expect((await ask('GET', '/hush/printers')).json).toMatchObject({ usual: null });
  });

  it('refuses a name or an address that hush config refuses, and says why', async () => {
    writeFileSync(config, '{}');
    expect(await keep('192.168.1.5', '192.168.1.5')).toEqual({ status: 400, json: { error: expect.stringContaining('cannot be a printer\'s name') } });
    expect(await keep('attic', 'http://me:secret@192.168.1.5')).toMatchObject({ status: 400 });
    expect(await ask('POST', '/hush/printers', {}, 'printer')).toMatchObject({ status: 400 });
    expect(saved()).toEqual({});
  });

  it.each([
    ['a page of another site', { Origin: 'http://news.example.com' }],
    ['a name that points here', { Host: 'news.example.com' }],
    ['a request without the mark of our page', { 'X-Hush-Page': undefined as unknown as string }],
  ])('turns away %s, for reading and for writing', async (_label, headers) => {
    writeFileSync(config, '{}');
    const own = Object.fromEntries(Object.entries({ 'X-Hush-Page': '1', ...headers }).filter(([, value]) => value !== undefined));
    const bare = (method: string, body = ''): Promise<number> =>
      new Promise((done, fail) => {
        const sent = request({ host: '127.0.0.1', port, method, path: '/hush/printers', headers: own }, (response) => done(response.resume().statusCode ?? 0));
        sent.on('error', fail);
        sent.end(body);
      });
    expect(await bare('GET')).toBe(403);
    expect(await bare('POST', JSON.stringify({ name: 'x', address: '10.0.0.1' }))).toBe(403);
    expect(saved()).toEqual({});
  });
});
