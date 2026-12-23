import { execFile, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { HUSH_VERSION, unhush } from '@u1-hush/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CORPUS, fixture, same } from '../run.js';

/**
 * docker/ as an owner uses it: the image is built from a release (a local mirror of one, made of
 * dist/hush.mjs) and compose.yaml starts the page, the relay and the watcher in front of
 * Snapmaker's Moonraker fork. An overlay file changes the ports, the mirror and how often health is asked.
 */
const here = fileURLToPath(new URL('../../', import.meta.url));
const built = join(here, 'dist');
if (!existsSync(join(built, 'hush.mjs'))) throw new Error('dist/hush.mjs is missing. Build it first: pnpm build --targets none');

const id = `hushhome${process.pid}`;
const work = mkdtempSync(join(tmpdir(), 'hush-home-'));
const prints = join(work, 'prints');
const MIRROR_PORT = 18931;
/** Not the user of the image, as on a NAS. On Linux the folder belongs to whoever runs the test. */
const USER = process.getuid?.() ?? 1026;
const env = { ...process.env, PRINTER: 'printer', TZ: 'Asia/Kolkata', PRINTS: prints, PUID: String(USER), PGID: String(process.getgid?.() ?? 100) };

function docker(args: readonly string[], input?: string): { code: number | null; out: string } {
  const run = spawnSync('docker', args, { encoding: 'utf8', env, input, maxBuffer: 64 * 1024 * 1024 });
  if (run.error) throw run.error;
  return { code: run.status, out: `${run.stdout}${run.stderr}`.trim() };
}
function must(args: readonly string[]): string {
  const { code, out } = docker(args);
  if (code !== 0) throw new Error(`docker ${args.join(' ')} ended with ${code}:\n${out}`);
  return out;
}
const compose = (...args: string[]): string => must(['compose', '-p', id, '-f', join(here, 'docker', 'compose.yaml'), '-f', join(work, 'overlay.yaml'), ...args]);
const container = (service: string): string => `${id}-${service}-1`;
const health = (name: string): string => must(['inspect', '-f', '{{.State.Health.Status}}', name]);
const address = (name: string, port: number): string => `http://127.0.0.1:${/:(\d+)/.exec(must(['port', name, `${port}/tcp`]))?.[1]}`;
/** The checksum is in the address, or Docker would take a program it downloaded for an earlier run. */
const mirror = (base: string): string => `${createHash('sha256').update(readFileSync(join(built, 'hush.mjs'))).digest('hex')}/${base}`;
const release = (base: string): string[] => ['--network', 'host', '--build-arg', `HUSH_DOWNLOADS=http://127.0.0.1:${MIRROR_PORT}/${mirror(base)}`, '--build-arg', `HUSH_VERSION=${HUSH_VERSION}`, join(here, 'docker')];

async function until<T>(what: string, look: () => T | null | Promise<T | null>, seconds = 40): Promise<T> {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const found = await look();
    if (found !== null && found !== false) return found;
    if (Date.now() > end) throw new Error(`Waited ${seconds} s for ${what}`);
    await sleep(250);
  }
}

beforeAll(async () => {
  for (const [base, sums] of [
    ['good', readFileSync(join(built, 'SHA256SUMS'), 'utf8')],
    ['changed', `${'0'.repeat(64)}  hush.mjs\n`],
    ['unlisted', `${'0'.repeat(64)}  hush-linux-x64\n`],
  ] as const) {
    const folder = join(work, 'mirror', mirror(base), 'download', `v${HUSH_VERSION}`);
    mkdirSync(folder, { recursive: true });
    copyFileSync(join(built, 'hush.mjs'), join(folder, 'hush.mjs'));
    writeFileSync(join(folder, 'SHA256SUMS'), sums);
  }
  mkdirSync(prints);
  writeFileSync(
    join(work, 'overlay.yaml'),
    `
x-test: &test
  build: { context: ${JSON.stringify(join(here, 'docker'))}, network: host, args: { HUSH_DOWNLOADS: "http://127.0.0.1:${MIRROR_PORT}/${mirror('good')}", HUSH_VERSION: "${HUSH_VERSION}" } }
  healthcheck: { interval: 2s }
services:
  page: { <<: *test, ports: !override ["127.0.0.1::4874"] }
  relay: { <<: *test, ports: !override ["127.0.0.1::4875"] }
  watch: { <<: *test }
networks: { default: { name: ${id} } }
`,
  );
  must(['network', 'create', id]);
  must(['run', '-d', '--rm', '--name', `${id}-printer`, '--network', id, '--network-alias', 'printer', '-p', '127.0.0.1::7125', 'u1-hush-moonraker']);
  // Served by the image that the build takes anyway, on the network that a build can be given.
  const serve = `const fs=require('fs');require('http').createServer((q,s)=>fs.readFile('/mirror'+q.url,(e,b)=>e?s.writeHead(404).end():s.end(b))).listen(${MIRROR_PORT})`;
  must(['run', '-d', '--rm', '--name', `${id}-mirror`, '--network', 'host', '-v', `${join(work, 'mirror')}:/mirror:ro`, 'node:22-alpine', 'node', '-e', serve]);
  await until('the printer', async () => ((await fetch(`${address(`${id}-printer`, 7125)}/server/info`).catch(() => null))?.ok ? true : null));
  compose('up', '-d', '--build');
});

afterAll(() => {
  docker(['compose', '-p', id, '-f', join(here, 'docker', 'compose.yaml'), '-f', join(work, 'overlay.yaml'), 'down', '-v', '--rmi', 'all']);
  docker(['rm', '-f', `${id}-printer`, `${id}-mirror`, `${id}-alone`]);
  docker(['rmi', '-f', `${id}-alone`]);
  docker(['network', 'rm', id]);
  rmSync(work, { recursive: true, force: true });
});

describe('Hush on a home server', () => {
  it('takes only the program that the release lists', async () => {
    // Side by side, because each of them starts a container.
    const build = (base: string): Promise<string> => promisify(execFile)('docker', ['build', '--progress', 'plain', ...release(base)], { env }).then(() => 'built', (error: { stderr: string }) => error.stderr);
    const [changed, unlisted] = await Promise.all([build('changed'), build('unlisted')]);
    expect(changed).toContain('hush.mjs: FAILED');
    expect(unlisted).toContain('did not complete successfully');
  });

  it('runs all three without rights of their own, and reports them healthy', async () => {
    for (const service of ['page', 'relay', 'watch']) {
      await until(`${service} to be healthy`, () => (health(container(service)) === 'healthy' ? true : null));
      expect(must(['exec', container(service), 'id', '-u'])).toBe(String(USER));
      expect(docker(['exec', container(service), 'touch', '/hush/hush.mjs']).code).not.toBe(0);
    }
  });

  it('page: serves the app to the network and keeps a printer over a new container', async () => {
    const page = (): string => address(container('page'), 4874);
    const app = await fetch(page());
    expect(app.status).toBe(200);
    expect(app.headers.get('content-security-policy')).toContain("connect-src 'self' http:");
    const mark = { 'X-Hush-Page': '1' };
    const kept = await fetch(`${page()}/hush/printers`, { method: 'POST', headers: mark, body: JSON.stringify({ name: '', address: 'printer' }) });
    expect(await kept.json()).toMatchObject({ usual: 'printer' });
    compose('up', '-d', '--force-recreate', 'page');
    const after = await until('the new page', () => fetch(`${page()}/hush/printers`, { headers: mark }).then((answer) => answer.json(), () => null));
    expect(after).toEqual({ printers: [{ name: null, address: 'printer' }], usual: 'printer' });
    // The line in compose.yaml for another level. The other two share the settings.
    compose('run', '--rm', 'page', 'config', 'level', 'silent');
    expect(must(['exec', container('watch'), 'cat', '/settings/hush.json'])).toMatch(/"level": "silent"/);
  });

  it('relay: a file sent to it is on the printer, quiet', async () => {
    const form = new FormData();
    form.append('path', 'home');
    form.append('file', new Blob([fixture('box-1t-pla.gcode').slice()]), 'box-1t-pla.gcode');
    expect((await fetch(`${address(container('relay'), 4875)}/api/files/local`, { method: 'POST', body: form })).status).toBe(201);
    const stored = await fetch(`${address(`${id}-printer`, 7125)}/server/files/gcodes/home/box-1t-pla_hush.gcode`);
    expect(same(unhush(new Uint8Array(await stored.arrayBuffer())), fixture('box-1t-pla.gcode'))).toBe(true);
  });

  it('watch: a file put into the shared folder gets its quiet copy there and on the printer', async () => {
    copyFileSync(join(CORPUS, 'box-1t-pla.gcode'), join(prints, 'shelf.gcode'));
    const copy = await until('the quiet copy', () => (existsSync(join(prints, 'shelf_hush.gcode')) ? readFileSync(join(prints, 'shelf_hush.gcode')) : null));
    expect(same(unhush(new Uint8Array(copy)), fixture('box-1t-pla.gcode'))).toBe(true);
    const stored = await until('it on the printer', async () => {
      const answer = await fetch(`${address(`${id}-printer`, 7125)}/server/files/gcodes/shelf_hush.gcode`);
      return answer.ok ? new Uint8Array(await answer.arrayBuffer()) : null;
    });
    expect(same(stored, new Uint8Array(copy))).toBe(true);
  });

  it('goes by the time zone it is given, and says so when it has none', () => {
    expect(must(['logs', container('watch')])).toMatch(/Quiet hours go by the clock here: it is \d\d:\d\d, time zone Asia\/(Kolkata|Calcutta)\./);
    const [, hour, minute] = /it is (\d\d):(\d\d)/.exec(must(['logs', container('relay')])) ?? [];
    const now = new Date(Date.now() + 5.5 * 3_600_000);
    const ago = (now.getUTCHours() * 60 + now.getUTCMinutes() - Number(hour) * 60 - Number(minute) + 1440) % 1440;
    expect(ago).toBeLessThan(5);
    const wrong = must(['exec', '-e', 'TZ=Europe/Berln', container('relay'), 'timeout', '2', 'node', '/hush/hush.mjs', 'watch', '/tmp']);
    expect(wrong).toContain('because it does not know the time zone "Europe/Berln"');
  });

  it('is unhealthy while the watched folder is gone, and well again when it is back', async () => {
    const alone = `${id}-alone`;
    must(['build', '-q', '-t', alone, ...release('good')]);
    must(['run', '-d', '--name', alone, '--health-interval', '1s', '--health-retries', '1', '--health-start-period', '0s', '--tmpfs', '/prints:mode=1777', '--entrypoint', 'sh', alone, '-c', 'mkdir /prints/in && exec node /hush/hush.mjs watch /prints/in']);
    await until('it to be healthy', () => (health(alone) === 'healthy' ? true : null));
    expect(must(['logs', alone])).toContain('has no time zone set. Quiet hours go by this clock. Set TZ, for example TZ=Europe/Berlin.');
    must(['exec', alone, 'rmdir', '/prints/in']);
    await until('it to say so', () => (must(['logs', alone]).includes('Waiting for it to come back') ? true : null));
    // Five minutes later, without the five minutes.
    must(['exec', alone, 'touch', '-d', '@1000000000', '/tmp/hush-alive']);
    await until('it to be unhealthy', () => (health(alone) === 'unhealthy' ? true : null));
    must(['exec', alone, 'mkdir', '/prints/in']);
    await until('it to be healthy again', () => (health(alone) === 'healthy' ? true : null));
  });

  it('ends at once when it is stopped', () => {
    const names = [...['page', 'relay', 'watch'].map(container), `${id}-alone`];
    // Docker kills with 137 whatever has not ended by itself in that time.
    must(['stop', '-t', '8', ...names]);
    expect(names.map((name) => must(['inspect', '-f', '{{.State.ExitCode}}', name]))).toEqual(['0', '0', '0', '0']);
  });
});
