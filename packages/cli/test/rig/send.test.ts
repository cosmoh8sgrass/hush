import { join } from 'node:path';
import { openPrintFile } from '@u1-hush/core';
import { afterAll, describe, expect, it } from 'vitest';
import { SITE_URL } from '../../src/site.js';
import { cleanWorkDirs, copyFixture, fixture, hush, read, same, workDir } from '../run.js';

/**
 * `hush send` against Snapmaker's own Moonraker fork in Docker, started by
 * test/moonraker-rig/run.sh with the printer's moonraker.conf. There is no Klipper behind it.
 */
const RIG = process.env['HUSH_RIG_URL'];
if (RIG === undefined || RIG === '') throw new Error('HUSH_RIG_URL is not set. Run these tests with "pnpm test:rig".');
const PRINTER = RIG.replace(/^http:\/\//, '');

afterAll(cleanWorkDirs);

async function stored(path: string): Promise<Uint8Array> {
  const response = await fetch(`${RIG}/server/files/gcodes/${encodeURIComponent(path)}`);
  expect(response.status).toBe(200);
  return new Uint8Array(await response.arrayBuffer());
}

async function metadata(path: string): Promise<Record<string, unknown>> {
  const response = await fetch(`${RIG}/server/files/metadata?filename=${encodeURIComponent(path)}`);
  expect(response.status).toBe(200);
  return ((await response.json()) as { result: Record<string, unknown> }).result;
}

async function listed(): Promise<string[]> {
  const response = await fetch(`${RIG}/server/files/list?root=gcodes`);
  return ((await response.json()) as { result: Array<{ path: string }> }).result.map((item) => item.path);
}

/** Fields that describe the stored file rather than the print. */
const FILE_FIELDS = new Set(['filename', 'size', 'modified', 'uuid', 'job_id', 'print_start_time', 'gcode_start_byte', 'gcode_end_byte']);

/** Every metadata field that differs between two uploads, file fields aside. */
function printDifferences(a: Record<string, unknown>, b: Record<string, unknown>): string[] {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].filter((key) => !FILE_FIELDS.has(key) && JSON.stringify(a[key]) !== JSON.stringify(b[key])).sort();
}

describe('hush send, against Snapmaker Moonraker', () => {
  it('uploads a plain G-code file byte for byte and does not start it', async () => {
    const dir = workDir();
    copyFixture('box-1t-pla.gcode', dir);
    const run = hush(['send', 'box-1t-pla.gcode', '--printer', PRINTER, '--json'], dir);
    expect(run.stderr).toBe('');
    expect(run.code).toBe(0);
    const json = JSON.parse(run.stdout) as { sent: { path: string; bytes: number; printStarted: boolean; hushed: boolean } };
    expect(json.sent).toMatchObject({ path: 'box-1t-pla.gcode', bytes: 992862, printStarted: false, hushed: false });
    expect(same(await stored('box-1t-pla.gcode'), fixture('box-1t-pla.gcode'))).toBe(true);
    expect(await listed()).toContain('box-1t-pla.gcode');
  });

  it('quiets a package, sends its plate as G-code, and the printer reads the same print from it', async () => {
    const dir = workDir();
    copyFixture('quad-4t-pla.gcode.3mf', dir);
    const original = hush(['send', 'quad-4t-pla.gcode.3mf', '--printer', PRINTER], dir);
    expect(original.code).toBe(0);
    expect(original.stdout).toContain('Uploaded quad-4t-pla_plate_1.gcode');
    expect(original.stdout).toContain("Start it on the printer's touchscreen.");

    const run = hush(['quad-4t-pla.gcode.3mf', '--send', PRINTER, '--json'], dir);
    expect(run.stderr).toBe('');
    expect(run.code).toBe(0);
    const json = JSON.parse(run.stdout) as { output: string; sent: { fileName: string; path: string; plate: string; hushed: boolean } };
    expect(json.sent).toMatchObject({ fileName: 'quad-4t-pla_hush_plate_1.gcode', path: 'quad-4t-pla_hush_plate_1.gcode', plate: 'plate_1.gcode', hushed: true });
    const written = openPrintFile(read(join(dir, json.output)), json.output);
    expect(same(await stored(json.sent.path), written.plates[0]?.gcode as Uint8Array)).toBe(true);
    expect(await listed()).toEqual(expect.arrayContaining(['quad-4t-pla_plate_1.gcode', 'quad-4t-pla_hush_plate_1.gcode']));

    const before = await metadata('quad-4t-pla_plate_1.gcode');
    const after = await metadata('quad-4t-pla_hush_plate_1.gcode');
    // Run by the fork's own metadata.py on upload. Only the time estimate may differ.
    expect(printDifferences(before, after).filter((key) => key !== 'estimated_time')).toEqual([]);
    expect(after['layer_count']).toBe(before['layer_count']);
    expect(after['filament_type']).toBe('PLA;PLA;PLA;PLA');
  });

  it('a .gcode.3mf uploaded as it is would be stored but not listed: that is why Hush sends the plate', async () => {
    const form = new FormData();
    form.append('root', 'gcodes');
    form.append('file', new Blob([fixture('box-1t-pla.gcode.3mf').slice()]), 'box-1t-pla.gcode.3mf');
    const response = await fetch(`${RIG}/server/files/upload`, { method: 'POST', body: form });
    expect(response.status).toBe(201);
    expect(await listed()).not.toContain('box-1t-pla.gcode.3mf');
  });

  // The premise of `hush ui`: a page from localhost may call the printer, the hosted page may not.
  it.each([
    ['http://localhost:5173', true],
    ['http://localhost:4874', true],
    [SITE_URL, false],
  ] as const)('CORS answer for a page from %s: allowed %s', async (origin, allowed) => {
    const response = await fetch(`${RIG}/server/files/upload`, {
      method: 'OPTIONS',
      headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' },
    });
    expect(response.headers.get('access-control-allow-origin')).toBe(allowed ? origin : null);
  });
});
