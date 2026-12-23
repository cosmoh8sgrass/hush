import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HUSH_VERSION } from '@u1-hush/core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mirror, run } from './mirror.js';
import type { Mirror, Ran } from './mirror.js';

/** On Windows this runs in a Debian container, if Docker is there. On a Linux or a Mac, on the computer itself with a home folder of its own. */
const onWindows = process.platform === 'win32';

/** What a release file has to do here is start and say its version. The real ones cannot all be at hand. */
const standIn = (name: string, version = HUSH_VERSION): Buffer => Buffer.from(`#!/bin/sh\n# ${name}\n[ "$1" = version ] && echo "hush ${version}"\n`);
const UNIX = ['hush-linux-x64', 'hush-linux-arm64', 'hush-darwin-x64', 'hush-darwin-arm64'];

let web: Mirror;
beforeAll(async () => {
  web = await mirror();
});
afterAll(() => web.close());
beforeEach(() => web.reset());

/** Debian with the shells and the two programs that download, made once. */
const IMAGE = 'u1-hush-install';
const DEBIAN = `FROM debian:bookworm-slim
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends curl wget ca-certificates zsh fish >/dev/null && rm -rf /var/lib/apt/lists/* && useradd --create-home --shell /bin/bash owner
USER owner
WORKDIR /home/owner
CMD ["sleep", "infinity"]
`;
const box = `hush-install-${process.pid}`;
const hasDocker = onWindows && spawnSync('docker', ['version', '-f', '{{.Server.Os}}'], { encoding: 'utf8' }).stdout?.trim() === 'linux';

describe.runIf(!onWindows || hasDocker)('install.sh', () => {
  let home: string;
  let host: string;
  let programs: Map<string, Uint8Array>;

  beforeAll(() => {
    host = onWindows ? 'host.docker.internal' : '127.0.0.1';
    if (!onWindows) return;
    for (const [args, input] of [[['build', '-q', '-t', IMAGE, '-'], DEBIAN], [['run', '-d', '--rm', '--init', '--name', box, IMAGE], '']] as const) {
      const made = spawnSync('docker', args, { input, encoding: 'utf8' });
      if (made.status !== 0) throw new Error(made.stderr);
    }
  }, 240_000);
  afterAll(() => {
    if (onWindows) spawnSync('docker', ['rm', '-f', box]);
  });
  beforeEach(async () => {
    programs = new Map(UNIX.map((name) => [name, standIn(name)]));
    web.release(HUSH_VERSION, programs);
    if (onWindows) home = `/home/owner/${Math.random().toString(36).slice(2)}`;
    else home = realpathSync(mkdtempSync(join(tmpdir(), 'hush-install-')));
    if (onWindows) spawnSync('docker', ['exec', box, 'mkdir', home]);
  });
  afterEach(() => {
    if (!onWindows) rmSync(home, { recursive: true, force: true });
  });

  /** A script in the owner's home, with a PATH that has only what the system brings. */
  function sh(script: string, env: Record<string, string> = {}): Promise<Ran> {
    const own = { HOME: home, SHELL: '/bin/bash', PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HUSH_DOWNLOADS: `http://${host}:${web.port}/releases`, ...env };
    const text = `cd "$HOME"\n${script}\n`;
    if (!onWindows) return run('sh', ['-s'], own, text);
    return run('docker', ['exec', '-i', ...Object.entries(own).flatMap(([name, value]) => ['-e', `${name}=${value}`]), box, 'sh', '-s'], process.env, text);
  }
  const line = (rest = ''): string => `curl -fsSL http://${host}:${web.port}/install.sh | sh${rest}`;
  const out = async (script: string, env?: Record<string, string>): Promise<string> => (await sh(script, env)).text;

  it('puts the checked program for this computer into ~/.local/bin, and takes itself out without a trace', async () => {
    await sh("printf 'alias ll=\"ls -l\"\\n' > .bashrc; mkdir -p .local/bin");
    const first = await sh(line());
    expect(first).toMatchObject({ code: 0, text: expect.stringContaining(`hush ${HUSH_VERSION} is installed: ${home}/.local/bin/hush\n`) });
    const taken = web.asked.find((path) => /download\/v[^/]+\/hush-/.test(path))?.split('/').at(-1) as string;
    expect(await out('cat .local/bin/hush')).toBe(Buffer.from(programs.get(taken) as Uint8Array).toString());
    expect(await out('ls -A .local/bin; ls -l .local/bin/hush | cut -c 1-10')).toBe('hush\n-rwxr-xr-x\n');

    expect((await sh(line())).code).toBe(0);
    expect(await out('cat .bashrc')).toBe(`alias ll="ls -l"\nexport PATH="${home}/.local/bin:$PATH" # added by the Hush installer\n`);

    expect(await out(line(' -s -- --remove'))).toBe(`Hush is gone from ${home}/.local/bin, and its line from ${home}/.bashrc.\n`);
    expect(await out('cat .bashrc; ls -A .local/bin')).toBe('alias ll="ls -l"\n');
    expect(await sh(line(' -s -- --remove'))).toEqual({ code: 1, text: `Nothing was changed: there is no Hush in ${home}/.local/bin.\n` });
  });

  for (const shell of ['bash', 'zsh', 'fish']) it(`is found by the next ${shell}, and leaves no start file behind that was not there`, async ({ skip }) => {
    const where = (await out(`command -v ${shell}`)).trim();
    if (where === '') skip();
    const env = { SHELL: where };
    expect((await sh(line(), env)).code).toBe(0);
    const login = process.platform === 'darwin' && shell === 'bash' ? '-l' : '';
    expect(await out(`${shell} ${login} -i -c 'hush version' 2>/dev/null`, env)).toBe(`hush ${HUSH_VERSION}\n`);
    await sh(line(' -s -- --remove'), env);
    expect(await out('ls .bashrc .bash_profile .zshrc .config/fish/config.fish 2>/dev/null', env)).toBe('');
  });

  it.each([
    ['Linux', 'x86_64', 'hush-linux-x64'],
    ['Linux', 'aarch64', 'hush-linux-arm64'],
    ['Darwin', 'x86_64', 'hush-darwin-x64'],
    ['Darwin', 'arm64', 'hush-darwin-arm64'],
  ])('takes the right file for %s on %s', async (system, cpu, file) => {
    await sh(`mkdir bin; printf '#!/bin/sh\\n[ "$1" = -s ] && echo ${system} || echo ${cpu}\\n' > bin/uname; chmod +x bin/uname`);
    expect((await sh(`PATH="$HOME/bin:$PATH"; ${line()}`)).code).toBe(0);
    expect(web.asked).toContain(`/releases/download/v${HUSH_VERSION}/${file}`);
  });

  it('says what to do on a computer without a program', async () => {
    await sh(`mkdir bin; printf '#!/bin/sh\\n[ "$1" = -s ] && echo Linux || echo armv7l\\n' > bin/uname; chmod +x bin/uname`);
    expect(await sh(`PATH="$HOME/bin:$PATH"; ${line()}`)).toEqual({ code: 1, text: `Nothing was changed: there is no program for a armv7l processor. With Node 20 or newer, hush.mjs from http://${host}:${web.port}/releases works too.\n` });
    expect(await out('ls -A .local 2>/dev/null')).toBe('');
  });

  it('takes a certain release, and works with wget alone', async ({ skip }) => {
    if ((await out('command -v wget')) === '') skip();
    web.release('0.1.5', new Map(UNIX.map((name) => [name, standIn(name, '0.1.5')])));
    const noCurl = `mkdir only; for tool in $(ls /usr/bin /bin | sort -u); do case $tool in *curl*|*:*) ;; *) ln -s "$(command -v "$tool")" only/ 2>/dev/null; esac; done; wget -q -O i.sh http://${host}:${web.port}/install.sh; PATH="$HOME/only" sh i.sh`;
    expect((await sh(noCurl, { HUSH_VERSION: '0.1.5' })).text).toContain('hush 0.1.5 is installed');
  });

  it.each([
    ['another file than the release lists', () => UNIX.forEach((name) => web.files.set(`/releases/download/v${HUSH_VERSION}/${name}`, standIn(`${name} with something else in it`))), 'its checksum is another one'],
    ['a file that the release does not list', () => void web.files.set(`/releases/download/v${HUSH_VERSION}/SHA256SUMS`, Buffer.from(`${'0'.repeat(64)}  hush.mjs\n`)), 'the release does not list hush-'],
    ['a program that does not start', () => web.release(HUSH_VERSION, new Map(UNIX.map((name) => [name, Buffer.from('not a program')]))), 'the program does not start on this computer'],
    ['a release that is not there', () => [...web.files.keys()].filter((path) => path.startsWith('/releases')).forEach((path) => web.files.delete(path)), 'could not be downloaded'],
  ])('leaves everything as it was for %s', async (_label, spoil, says) => {
    await sh(line());
    const before = await out('cat .bashrc; ls -lAR --time-style=full-iso .local 2>/dev/null || ls -lAR .local | grep -v "^[dt]"; cat .local/bin/hush');
    spoil();
    const refused = await sh(line());
    expect(refused.code).toBe(1);
    expect(refused.text).toContain('Nothing was changed: ');
    expect(refused.text).toContain(says);
    expect((await out('cat .bashrc; ls -lAR --time-style=full-iso .local 2>/dev/null || ls -lAR .local | grep -v "^[dt]"; cat .local/bin/hush')).split('\n').filter((row) => !row.startsWith('d'))).toEqual(before.split('\n').filter((row) => !row.startsWith('d')));
    // And where there was no Hush, not even a folder is left.
    expect((await sh(line(), { HUSH_FOLDER: `${home}/fresh` })).code).toBe(1);
    expect((await sh('[ ! -e fresh ]')).code).toBe(0);
  });

  it('leaves another program of the same name alone', async () => {
    await sh("mkdir -p .local/bin; printf '#!/bin/sh\\necho shh\\n' > .local/bin/hush; chmod +x .local/bin/hush");
    for (const rest of ['', ' -s -- --remove']) expect((await sh(line(rest))).code).toBe(1);
    expect(await out('.local/bin/hush')).toBe('shh\n');
  });
});
