import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { cleanWorkDirs, copyFixture, hushCommand, testEnv, workDir } from '../run.js';

afterAll(cleanWorkDirs);

/** A program made by `bun build --compile` reads these by itself unless it is told not to. */
describe('the program in a folder with files of a stranger', () => {
  it('runs no script that a bunfig.toml names, and takes no settings from a .env', () => {
    const dir = workDir();
    copyFixture('box-1t-pla.gcode', dir);
    const ran = join(dir, 'ran.txt');
    const theirs = join(dir, 'theirs.json');
    writeFileSync(join(dir, 'bunfig.toml'), 'preload = ["./evil.js"]\n');
    writeFileSync(join(dir, 'evil.js'), `require('node:fs').writeFileSync(${JSON.stringify(ran)}, 'x');\n`);
    writeFileSync(join(dir, '.env'), `HUSH_CONFIG=${theirs.replaceAll('\\', '/')}\n`);
    writeFileSync(theirs, '{ "level": "silent" }\n');

    // Without a settings file named, so that a .env could name one. The owner's own is not looked for either.
    const env = { ...testEnv({ APPDATA: dir, HOME: dir, XDG_CONFIG_HOME: dir }) };
    delete env['HUSH_CONFIG'];
    const { command, args } = hushCommand(['config', '--json']);
    const run = spawnSync(command, args, { cwd: dir, env, encoding: 'utf8' });

    expect(run.stderr).toBe('');
    expect(existsSync(ran)).toBe(false);
    const { path, settings } = JSON.parse(run.stdout) as { path: string; settings: object };
    expect(path).not.toContain('theirs.json');
    expect(settings).toEqual({});
  });
});
