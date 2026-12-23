import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { simulate } from '@u1-hush/sim';
import { afterAll, describe, expect, it } from 'vitest';
import { duration } from '../src/format.js';
import { secondsPerRow } from '../src/report-page.js';
import { cleanWorkDirs, copyFixture, fixture, hush, read, workDir } from './run.js';

afterAll(cleanWorkDirs);

const text = (html: string): string => html.replace(/<style>[^]*?<\/style>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('--report', () => {
  it('one page with nothing to load, whose numbers are those of the two files', () => {
    const dir = workDir();
    copyFixture('quad-4t-pla.gcode', dir);
    const run = hush(['quad-4t-pla.gcode', '--start', '20:30', '--quiet-hours', '20:00-21:15=evening,21:15-07:00=silent', '--report', 'plan.html'], dir);
    expect(run.code).toBe(0);
    expect(run.stdout).toContain('Report page: plan.html');
    const html = readFileSync(join(dir, 'plan.html'), 'utf8');
    // No script, no address and no file: what a browser would fetch, or run.
    expect(html).not.toMatch(/https?:|src=|<script|@import|url\(|<link/i);
    expect(html).toContain("default-src 'none'");

    const before = simulate(fixture('quad-4t-pla.gcode'));
    const after = simulate(read(join(dir, 'quad-4t-pla_hush.gcode')));
    const page = text(html);
    expect(page).toContain('Quiet hours 20:00-21:15 at Evening, 21:15-07:00 at Silent');
    expect(page).toContain(`Print time ${duration(after.total.time)}`);
    const rows = secondsPerRow(before.total.secondsAtVelocity).map((seconds, i) => [seconds, secondsPerRow(after.total.secondsAtVelocity)[i] as number]);
    const shown = (seconds: number): string => (seconds < 0.5 ? 'none' : duration(seconds));
    ['up to 100', '100 to 200', '200 to 300', '300 to 400', 'above 400'].forEach((range, i) => {
      expect(page).toContain(`${range} ${rows[i]?.map(shown).join(' ')}`);
    });
    // The start routine is not quiet, so the strip begins with a part that is as sliced.
    expect(html).toMatch(/aria-label="as sliced for \d+ min, then Evening for \d+ min, then Silent for [^"]+"/);
  });

  it('several files, one of them refused, with names as text', () => {
    const dir = workDir();
    copyFixture('box-1t-pla.gcode', dir, 'a & b.gcode');
    writeFileSync(join(dir, 'broken.gcode'), 'nothing');
    expect(hush(['.', '--report', 'all.html', '--quiet'], dir).code).toBe(1);
    const html = readFileSync(join(dir, 'all.html'), 'utf8');
    expect(html).toContain('a &#38; b.gcode');
    expect(text(html)).toContain('broken.gcode Refused. This does not look like a sliced print');
  });

  it('is refused before any work when it would replace the print or not open as a page', () => {
    const dir = workDir();
    copyFixture('box-1t-pla.gcode', dir, 'box.gcode');
    expect(hush(['box.gcode', '--report', 'box.gcode'], dir).code).toBe(2);
    expect(hush(['box.gcode', '--report', 'plan.pdf'], dir).stderr).toContain('has to end in .html');
    expect(existsSync(join(dir, 'box_hush.gcode'))).toBe(false);
    expect(readdirSync(dir)).toEqual(['box.gcode']);
  });

  it('puts every second of motion in exactly one row', () => {
    const bins = simulate(fixture('box-1t-pla.gcode')).total.secondsAtVelocity;
    const sum = (list: readonly number[]): number => list.reduce((a, b) => a + b, 0);
    expect(sum(secondsPerRow(bins))).toBeCloseTo(sum(bins), 6);
    expect(secondsPerRow(bins.map((_, i) => (i === 9 ? 1 : 0)))).toEqual([1, 0, 0, 0, 0]);
    expect(secondsPerRow(bins.map((_, i) => (i === 10 ? 1 : 0)))).toEqual([0, 1, 0, 0, 0]);
  });
});
