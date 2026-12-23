import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { HUSH_VERSION } from '@u1-hush/core';
import { afterEach, describe, expect, it } from 'vitest';
import { hush, hushProcess } from './run.js';
import type { Run } from './run.js';

let server: Server | null = null;
afterEach(() => {
  server?.close();
  server = null;
});

/** `hush version --check` against a server that answers the way GitHub does. */
async function check(status: number, body: string): Promise<Run & { asked: string[] }> {
  const asked: string[] = [];
  const github = createServer((request, response) => {
    asked.push(`${request.method} ${request.url} ${request.headers['user-agent']}`);
    response.writeHead(status, { 'content-type': 'application/json' }).end(body);
  });
  server = github;
  await new Promise<void>((resolve) => github.listen(0, '127.0.0.1', resolve));
  const child = hushProcess(['version', '--check'], undefined, { HUSH_RELEASES: `http://127.0.0.1:${(github.address() as AddressInfo).port}/latest` });
  let stdout = '';
  let stderr = '';
  child.stdout?.on('data', (part: Buffer) => (stdout += part.toString()));
  child.stderr?.on('data', (part: Buffer) => (stderr += part.toString()));
  const code = await new Promise<number | null>((resolve) => child.on('close', resolve));
  return { code, stdout, stderr, asked };
}

describe('hush version', () => {
  it('is the one that the image for a home server downloads', () => {
    expect(readFileSync(new URL('../docker/Dockerfile', import.meta.url), 'utf8')).toContain(`ARG HUSH_VERSION=${HUSH_VERSION}\n`);
  });

  it('names the version, and asks nobody unless told to', () => {
    // Nothing listens there, so asking would show as an error.
    const nobody = { HUSH_RELEASES: 'http://127.0.0.1:9/latest' };
    expect(hush(['version'], undefined, nobody)).toEqual({ code: 0, stdout: `hush ${HUSH_VERSION}\n`, stderr: '' });
    expect(hush(['--version'], undefined, nobody)).toEqual({ code: 0, stdout: `hush ${HUSH_VERSION}\n`, stderr: '' });
    const checked = hush(['version', '--check'], undefined, nobody);
    expect(checked.code).toBe(1);
    expect(checked.stderr).toContain('GitHub did not answer. Look at https://github.com/');
  });

  it('tells a newer release from this one and from an older one', async () => {
    const [major, minor, patch] = HUSH_VERSION.split('.').map(Number) as [number, number, number];
    const newer = await check(200, JSON.stringify({ tag_name: `v${major}.${minor + 10}.0`, body: 'text' }));
    expect(newer).toMatchObject({ code: 0, stderr: '' });
    expect(newer.stdout).toContain(`Hush ${major}.${minor + 10}.0 is out: https://github.com/`);
    // One question, with nothing in it that tells one owner from another.
    expect(newer.asked).toEqual(['GET /latest hush']);
    expect((await check(200, JSON.stringify({ tag_name: `v${major}.${minor}.${patch}` }))).stdout).toContain('This is the newest release.');
    expect((await check(200, JSON.stringify({ tag_name: 'v0.0.9' }))).stdout).toContain('This is the newest release.');
  });

  it('says so when there is no release or no useful answer', async () => {
    expect((await check(404, '{"message":"Not Found"}')).stdout).toContain('There is no release on GitHub yet');
    for (const [status, body] of [[403, '{"message":"rate limit"}'], [200, '<html>'], [200, '{"tag_name":"nightly"}']] as const) {
      const run = await check(status, body);
      expect(run.code).toBe(1);
      expect(run.stderr).toContain(`GitHub gave no version (answer ${status}).`);
    }
  });
});
