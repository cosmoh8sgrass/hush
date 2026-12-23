import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HUSH_VERSION } from '@u1-hush/core';

export const cli = fileURLToPath(new URL('../../', import.meta.url));
export const site = join(cli, '..', '..', 'apps', 'web', 'public');
export const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** A server with the two installers of the site and a release laid out as on GitHub. */
export interface Mirror {
  port: number;
  /** Paths, in the order they were asked for. */
  asked: string[];
  /** What it answers with, by path. A test spoils it. */
  files: Map<string, Uint8Array>;
  /** Only the installers, and nothing asked yet. */
  reset: () => void;
  release: (version: string, programs: ReadonlyMap<string, Uint8Array>) => void;
  close: () => void;
}

export async function mirror(): Promise<Mirror> {
  const asked: string[] = [];
  const files = new Map<string, Uint8Array>();
  const server = createServer((request, response) => {
    const path = request.url ?? '/';
    asked.push(path);
    const latest = /^\/releases\/latest\/download\/(.+)$/.exec(path)?.[1];
    if (latest !== undefined) return void response.writeHead(302, { Location: `/releases/download/v${HUSH_VERSION}/${latest}` }).end();
    const bytes = files.get(path);
    if (bytes === undefined) response.writeHead(404).end();
    // What a server calls a file whose ending it does not know.
    else response.writeHead(200, { 'Content-Type': 'application/octet-stream' }).end(bytes);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return {
    port: (server.address() as AddressInfo).port,
    asked,
    files,
    reset: () => {
      asked.length = 0;
      files.clear();
      for (const name of ['install.ps1', 'install.sh']) files.set(`/${name}`, readFileSync(join(site, name)));
    },
    release: (version, programs) => {
      for (const [name, bytes] of programs) files.set(`/releases/download/v${version}/${name}`, bytes);
      files.set(`/releases/download/v${version}/SHA256SUMS`, Buffer.from([...programs].map(([name, bytes]) => `${sha(bytes)}  ${name}\n`).join('')));
    },
    close: () => void server.close(),
  };
}

export interface Ran {
  code: number;
  /** Both streams, as the owner sees them. */
  text: string;
}

/** Not the synchronous kind: the mirror has to answer in the meantime. */
export function run(command: string, args: readonly string[], env: NodeJS.ProcessEnv, input = ''): Promise<Ran> {
  return new Promise((done) => {
    const child = execFile(command, args, { env, encoding: 'utf8' }, (error, stdout, stderr) => done({ code: error === null ? 0 : Number(error.code), text: `${stdout}${stderr}`.replaceAll('\r\n', '\n') }));
    child.stdin?.end(input);
  });
}
