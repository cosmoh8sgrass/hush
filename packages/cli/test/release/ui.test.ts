import type { ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { hushProcess } from '../run.js';

/**
 * `hush ui` serves the web app carried inside the built file. Only a build has it, so this
 * runs in the release suite: `HUSH_CLI=dist/<file> vitest run --config vitest.release.config.ts`.
 */

let child: ChildProcess | null = null;

afterEach(() => {
  child?.kill();
  child = null;
});

/** A port nothing listens on right now. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => (typeof address === 'object' && address !== null ? resolve(address.port) : reject(new Error('no port'))));
    });
  });
}

/** Start `hush ui` and wait for the line that says where it is. */
function startUi(port: number): Promise<string> {
  const proc = hushProcess(['ui', '--port', String(port), '--no-open']);
  child = proc;
  return new Promise((resolve, reject) => {
    let out = '';
    let err = '';
    proc.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      const m = /Hush is open at (http:\/\/localhost:\d+)/.exec(out);
      if (m?.[1] !== undefined) resolve(m[1]);
    });
    proc.stderr?.on('data', (chunk: Buffer) => {
      err += chunk.toString();
    });
    proc.on('exit', (code) => reject(new Error(`hush ui exited with ${code}: ${err}`)));
  });
}

describe('hush ui', () => {
  it('serves the page with the hosted policy, opened only to plain HTTP for the printer', async () => {
    const port = await freePort();
    const url = await startUi(port);
    expect(url).toBe(`http://localhost:${port}`);
    const page = await fetch(`http://127.0.0.1:${port}/`);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
    const policy = page.headers.get('content-security-policy') ?? '';
    const directives = policy.split(';').map((d) => d.trim());
    expect(directives).toContain("connect-src 'self' http:");
    expect(directives.filter((d) => d.startsWith('connect-src'))).toHaveLength(1);
    expect(directives).toContain("default-src 'none'");
    expect(directives).toContain("script-src 'self'");
    expect(directives).toContain("frame-ancestors 'none'");
    const html = await page.text();
    expect(html).not.toMatch(/http-equiv\s*=\s*["']?content-security-policy/i);

    // Every script the page loads is served, with a type the browser will run under nosniff.
    const scripts = [...html.matchAll(/<script[^>]+src="\.?\/?([^"]+)"/g)].map((m) => m[1] as string);
    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts) {
      const response = await fetch(`http://127.0.0.1:${port}/${script}`);
      expect(response.status, script).toBe(200);
      expect(response.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    }

    expect((await fetch(`http://127.0.0.1:${port}/_headers`)).status).toBe(404);
    expect((await fetch(`http://127.0.0.1:${port}/..%2F..%2Fpackage.json`)).status).toBe(404);
    expect((await fetch(`http://127.0.0.1:${port}/`, { method: 'POST' })).status).toBe(405);
  });

  it('a port in use is a plain refusal', async () => {
    const port = await freePort();
    await startUi(port);
    const first = child;
    child = null;
    try {
      const second = hushProcess(['ui', '--port', String(port), '--no-open']);
      const result = await new Promise<{ code: number | null; stderr: string }>((resolve) => {
        let stderr = '';
        second.stderr?.on('data', (chunk: Buffer) => {
          stderr += chunk.toString();
        });
        second.on('exit', (code) => resolve({ code, stderr }));
      });
      expect(result.code).toBe(1);
      expect(result.stderr).toBe(`hush: Port ${port} is already in use on this computer. Choose another: hush ui --port ${port + 1}\n`);
    } finally {
      first?.kill();
    }
  });
});
