import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { cleanWorkDirs, copyFixture, hush, workDir } from './run.js';

afterAll(cleanWorkDirs);

/** Nothing listens on these ports, so the refusal says which printer Hush went to. */
const TWO = { 'printer.bedroom': '127.0.0.1:1', 'printer.workshop': '127.0.0.1:2' };

function owner(settings: Record<string, string>): { run: (...args: string[]) => ReturnType<typeof hush>; saved: () => unknown } {
  const dir = workDir();
  copyFixture('box-1t-pla.gcode', dir, 'box.gcode');
  const config = join(dir, 'settings.json');
  writeFileSync(config, JSON.stringify(settings));
  return { run: (...args) => hush(args, dir, { HUSH_CONFIG: config }), saved: () => JSON.parse(readFileSync(config, 'utf8')) };
}

describe('several printers', () => {
  it.each([
    ['send', ['send', 'box.gcode', '--printer', 'Bedroom']],
    ['--printer=name', ['send', 'box.gcode', '--printer=bedroom']],
    ['--send', ['box.gcode', '--send', 'bedroom', '--quiet']],
    ['night', ['night', '--printer', 'bedroom']],
    ['on', ['on', '--printer', 'bedroom']],
    ['status', ['status', '--printer', 'bedroom']],
    ['printer files', ['printer', 'files', '--printer', 'bedroom']],
  ])('%s takes a name where it takes an address', (_label, args) => {
    const run = owner(TWO).run(...args);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain('http://127.0.0.1:1.');
  });

  it('asks which one when none is the usual, and goes to the usual one when there is', () => {
    const { run, saved } = owner(TWO);
    expect(run('send', 'box.gcode')).toMatchObject({ code: 2, stderr: expect.stringContaining('You have 2 printers: bedroom, workshop. Say which one') });
    expect(run('config', 'printer', 'workshop').code).toBe(0);
    expect(run('send', 'box.gcode').stderr).toContain('http://127.0.0.1:2.');
    expect(run('box.gcode', '--to-printer', '--quiet').stderr).toContain('http://127.0.0.1:2.');
    // A usual printer that is gone would leave a name nobody answers to.
    expect(run('config', 'printer.workshop', 'default').stdout).toContain('neither is the usual printer');
    expect(saved()).toEqual({ 'printer.bedroom': '127.0.0.1:1' });
    expect(run('send', 'box.gcode').stderr).toContain('http://127.0.0.1:1.');
  });

  it('does not take a wrong name for a host', () => {
    const { run, saved } = owner(TWO);
    for (const args of [['send', 'box.gcode', '--printer', 'bedrom'], ['config', 'printer', 'bedrom']]) {
      expect(run(...args)).toMatchObject({ code: 2, stderr: expect.stringContaining('"bedrom" is not one of your printers (bedroom, workshop).') });
    }
    expect(run('config', 'printer.192', '10.0.0.4').code).toBe(2);
    expect(run('config', 'printer.off', '10.0.0.4').code).toBe(2);
    expect(run('config', 'printer.attic', 'http://me:secret@10.0.0.4').code).toBe(2);
    expect(saved()).toEqual(TWO);
    // Without names, a bare word is a host, as it always was.
    expect(owner({}).run('send', 'box.gcode', '--printer', 'no-such-host-here').stderr).toContain('http://no-such-host-here:7125');
  });

  it('hush status and hush doctor look at all of them', () => {
    const { run } = owner({ ...TWO, printer: 'workshop' });
    const status = run('status');
    expect(status).toMatchObject({ code: 1, stderr: '' });
    expect(status.stdout).toMatch(/^bedroom\n {2}No answer from http:\/\/127\.0\.0\.1:1\..*\n\nworkshop\n {2}No answer from http:\/\/127\.0\.0\.1:2\./);
    const looked = JSON.parse(run('doctor', '--json').stdout) as { findings: Array<{ about: string }> };
    expect(looked.findings.map(({ about }) => about).filter((about) => about.endsWith(': Printer'))).toEqual(['bedroom: Printer', 'workshop: Printer']);
  });

  it('the Tab key offers their names', () => {
    const { run } = owner(TWO);
    const { stdout } = run('completions', 'bash');
    expect(stdout).toContain("--printer) COMPREPLY=($(compgen -W 'bedroom workshop'");
    expect(stdout).toContain("--send) COMPREPLY=($(compgen -W 'bedroom workshop'");
    expect(run('config').stdout).toMatch(/^printer\.workshop +127\.0\.0\.1:2 +your settings$/m);
  });
});
