import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { HUSH_VERSION } from '@u1-hush/core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cli, mirror, run, sha, site } from './mirror.js';
import type { Mirror, Ran } from './mirror.js';

let web: Mirror;
beforeAll(async () => {
  web = await mirror();
});
afterAll(() => web.close());
beforeEach(() => web.reset());

/** The line that an owner pastes, with the real program, a folder of its own and a registry key instead of the PATH of whoever runs this. */
describe.runIf(process.platform === 'win32')('install.ps1', () => {
  const PROGRAM = 'hush-windows-x64.exe';
  const LINE = (): string => `irm http://127.0.0.1:${web.port}/install.ps1 | iex`;
  const REMOVE = (): string => `& ([scriptblock]::Create((irm http://127.0.0.1:${web.port}/install.ps1))) -Remove`;
  const PATH = '%SystemRoot%\\of-hush-test;C:\\Tools;';
  const key = `HKCU\\Software\\HushTest-${process.pid}`;
  let work: string;
  let folder: string;
  let real: Uint8Array;

  const powershell = (script: string, env: Record<string, string> = {}): Promise<Ran> =>
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      ...process.env,
      HUSH_DOWNLOADS: `http://127.0.0.1:${web.port}/releases`,
      HUSH_FOLDER: folder,
      HUSH_PATH_KEY: `Registry::${key}`,
      HUSH_CLASSES: `${key}\\Classes`,
      HUSH_CONFIG: join(work, 'settings.json'),
      ...env,
    });
  const reg = (...args: string[]): string => spawnSync('reg.exe', args, { encoding: 'utf8' }).stdout;
  const path = (): string => /Path\s+(REG_\w+\s+.*)/.exec(reg('query', key, '/v', 'Path'))?.[1]?.trimEnd() ?? 'none';

  beforeAll(() => {
    const built = join(cli, 'dist', PROGRAM);
    if (!existsSync(built)) throw new Error(`${built} is missing. Build it first: pnpm build --targets windows-x64`);
    real = readFileSync(built);
  });
  beforeEach(() => {
    work = realpathSync.native(mkdtempSync(join(tmpdir(), 'hush install ')));
    folder = join(work, 'Programs', 'Hush');
    web.release(HUSH_VERSION, new Map([[PROGRAM, real]]));
    reg('add', key, '/v', 'Path', '/t', 'REG_EXPAND_SZ', '/d', PATH, '/f');
  });
  afterEach(() => {
    reg('delete', key, '/f');
    rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it('puts the checked program on the PATH, works at once, and takes itself out without a trace', async () => {
    const first = await powershell(`${LINE()}; hush version; hush explorer install | Out-Null`);
    expect(first.text).toContain(`hush ${HUSH_VERSION} is installed: ${join(folder, 'hush.exe')}\n`);
    expect(first.text).toMatch(new RegExp(`\nhush ${HUSH_VERSION.replaceAll('.', '\\.')}\n$`));
    expect(readdirSync(folder)).toEqual(['hush.exe']);
    expect(sha(readFileSync(join(folder, 'hush.exe')))).toBe(sha(real));
    // Still with %SystemRoot% in it, and still of the kind that Windows fills in.
    expect(path()).toBe(`REG_EXPAND_SZ    ${PATH}${folder};`);
    expect(reg('query', `${key}\\Classes`, '/s')).toContain('Make quiet with Hush');

    expect((await powershell(LINE())).code).toBe(0);
    expect(path()).toBe(`REG_EXPAND_SZ    ${PATH}${folder};`);

    const gone = await powershell(REMOVE());
    expect(gone.text).toContain(`Hush is gone from ${folder} and from your PATH.`);
    expect(existsSync(folder)).toBe(false);
    expect(path()).toBe(`REG_EXPAND_SZ    ${PATH}`);
    expect(reg('query', `${key}\\Classes`, '/s')).not.toContain('Make quiet with Hush');
    expect((await powershell(REMOVE())).text).toBe(`Nothing was changed: there is no Hush in ${folder}.\n`);
  });

  it('updates a Hush that is running, and cleans up when it is closed', async () => {
    await powershell(LINE());
    const running = spawn(join(folder, 'hush.exe'), ['watch', work, '--no-settings'], { stdio: ['ignore', 'pipe', 'ignore'] });
    await new Promise((started) => running.stdout.once('data', started));
    expect((await powershell(LINE())).text).toContain('is installed');
    expect(readdirSync(folder)).toEqual(['hush.exe', expect.stringMatching(/^hush\.old-[0-9a-f]{8}\.exe$/)]);
    const ended = new Promise((done) => running.once('exit', done));
    running.kill();
    await ended;
    await sleep(500);
    await powershell(LINE());
    expect(readdirSync(folder)).toEqual(['hush.exe']);
  });

  it.each([
    ['another file than the release lists', () => void web.files.set(`/releases/download/v${HUSH_VERSION}/${PROGRAM}`, Buffer.concat([real, Buffer.from('x')])), 'its checksum is another one'],
    ['a file that the release does not list', () => void web.files.set(`/releases/download/v${HUSH_VERSION}/SHA256SUMS`, Buffer.from(`${sha(real)}  hush.mjs\n`)), `the release does not list ${PROGRAM}`],
    ['a program that does not start', () => web.release(HUSH_VERSION, new Map([[PROGRAM, Buffer.from('MZ')]])), 'the program does not start on this computer'],
    ['a release that is not there', () => web.files.clear(), 'could not be downloaded'],
  ])('leaves everything as it was for %s', async (_label, spoil, says) => {
    const script = join(site, 'install.ps1');
    spoil();
    const before = existsSync(folder);
    const refused = await run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { ...process.env, HUSH_DOWNLOADS: `http://127.0.0.1:${web.port}/releases`, HUSH_FOLDER: folder, HUSH_PATH_KEY: `Registry::${key}` });
    expect(refused.text).toContain('Nothing was changed: ');
    expect(refused.text.replaceAll('\n', '')).toContain(says);
    expect(refused.code).toBe(1);
    expect([before, existsSync(folder)]).toEqual([false, false]);
    expect(path()).toBe(`REG_EXPAND_SZ    ${PATH}`);
  });
});
