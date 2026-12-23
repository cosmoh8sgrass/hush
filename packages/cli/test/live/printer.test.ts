import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { printer, ready } from '../../../printer/test/live/rig.js';
import { cleanWorkDirs, copyFixture, fixture, hush, read, same, workDir } from '../run.js';

/** `hush printer` against a printer that is running, live in Docker. */
const BASE = printer('prints');
const PRINTER = BASE.slice('http://'.length);

beforeAll(() => ready(BASE));
afterAll(cleanWorkDirs);

const stored = async (path: string): Promise<Uint8Array> => new Uint8Array(await (await fetch(`${BASE}/server/files/gcodes/${path.split('/').map(encodeURIComponent).join('/')}`)).arrayBuffer());

async function put(name: string, folder: string, bytes: Uint8Array): Promise<void> {
  const form = new FormData();
  form.set('path', folder);
  form.set('file', new Blob([bytes.slice()]), name);
  expect((await fetch(`${BASE}/server/files/upload`, { method: 'POST', body: form })).status).toBe(201);
}

describe('hush printer', () => {
  it('puts a quiet copy next to a print that is there already, the same one hush <file> makes, and starts nothing', async () => {
    await put('shade two.gcode', 'cli lamps', fixture('box-1t-pla.gcode'));
    const run = hush(['printer', 'quiet', 'SHADE', '--level', 'silent', '--printer', PRINTER]);
    expect(run).toMatchObject({ code: 0, stderr: '' });
    expect(run.stdout).toMatch(/^On the printer as cli lamps\/shade two_hush\.gcode, next to the sliced file\.\n/);
    expect(run.stdout).toMatch(/Start it on the printer's touchscreen/);

    const dir = workDir();
    copyFixture('box-1t-pla.gcode', dir, 'shade two.gcode');
    expect(hush(['shade two.gcode', '--level', 'silent'], dir).code).toBe(0);
    expect(same(await stored('cli lamps/shade two_hush.gcode'), read(`${dir}/shade two_hush.gcode`))).toBe(true);
    expect(same(await stored('cli lamps/shade two.gcode'), fixture('box-1t-pla.gcode'))).toBe(true);

    const files = JSON.parse(hush(['printer', 'files', '--json', '--printer', PRINTER]).stdout) as { files: Array<{ path: string; hush: boolean; seconds: number }> };
    const ours = files.files.filter(({ path }) => path.startsWith('cli lamps/'));
    expect(ours.map(({ path, hush: quiet }) => [path, quiet])).toEqual([
      ['cli lamps/shade two_hush.gcode', true],
      ['cli lamps/shade two.gcode', false],
    ]);
    expect(hush(['printer', 'files', '--printer', PRINTER]).stdout).toMatch(/cli lamps\/shade two_hush\.gcode .* yes, by Hush\n/);

    const { result } = (await (await fetch(`${BASE}/printer/objects/query?print_stats`)).json()) as { result: { status: { print_stats: { state: string } } } };
    expect(result.status.print_stats.state).toBe('standby');
  });

  it('refuses what is quiet already, what is not there and a name that fits two', async () => {
    await put('twin-a.gcode', '', fixture('box-1t-pla.gcode'));
    await put('twin-b.gcode', '', fixture('box-1t-pla.gcode'));
    const quiet = (name: string) => hush(['printer', 'quiet', name, '--printer', PRINTER]);
    expect(quiet('shade two_hush.gcode')).toMatchObject({ code: 1, stdout: '', stderr: 'hush: cli lamps/shade two_hush.gcode is quiet already. For another level, name the sliced file it was made from.\n' });
    expect(quiet('nothing like it')).toMatchObject({ code: 1, stderr: 'hush: There is no print called "nothing like it" on the printer. "hush printer files" lists them.\n' });
    expect(quiet('twin')).toMatchObject({ code: 1, stderr: 'hush: "twin" fits 2 prints: twin-b.gcode, twin-a.gcode. Write more of the name.\n' });
  });
});
