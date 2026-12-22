import { describe, expect, it } from 'vitest';
import { fixture, hushPipe, library, same } from './run.js';

describe('hush - , through a pipe', () => {
  it.each(['quad-4t-pla.gcode', 'box-1t-pla.gcode.3mf'])('%s: only the quiet print is on stdout, the report is on stderr, and undo gives the print back', (name) => {
    const run = hushPipe(['-', '--level', 'silent'], fixture(name));
    expect(run.code).toBe(0);
    expect(same(run.stdout, library(fixture(name), name, { level: 'silent' }).saved)).toBe(true);
    expect(run.stderr).toMatch(/^The quiet print went to the standard output\.\nSilent for the whole print\n {2}Time /);
    const back = hushPipe(['undo', '-'], run.stdout);
    expect(back).toMatchObject({ code: 0, stderr: '' });
    if (name.endsWith('.gcode')) expect(same(back.stdout, fixture(name))).toBe(true);
    else expect(same(library(back.stdout, name, { level: 'silent' }).results[0]?.output as Uint8Array, library(fixture(name), name, { level: 'silent' }).results[0]?.output as Uint8Array)).toBe(true);
  });

  it('a print with nothing to change is passed on, because the next program in the pipe needs one', () => {
    const input = fixture('box-1t-pla.gcode');
    const run = hushPipe(['-', '--quiet-hours', '03:00-04:00', '--start', '2026-12-22T10:00:00+05:30'], input);
    expect(run.code).toBe(0);
    expect(same(run.stdout, input)).toBe(true);
    expect(run.stderr).toContain('The print was passed on as it came.');
  });

  it.each([
    ['nothing', new Uint8Array(), 'Nothing came through the pipe.'],
    ['something that is not a print', new TextEncoder().encode('hello'), 'does not look like a sliced print'],
  ])('refuses %s with nothing on stdout, so a bad print is never passed on as a quiet one', (_label, input, message) => {
    const run = hushPipe(['-'], input);
    expect(run.code).toBe(1);
    expect(run.stdout).toHaveLength(0);
    expect(run.stderr).toContain(message);
  });
});
