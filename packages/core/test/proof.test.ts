import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { hush, proofLines, proveFile, withWait } from '../src/index.js';

const sliced = new Uint8Array(readFileSync(fileURLToPath(new URL('../../../fixtures/corpus/box-1t-pla.gcode', import.meta.url))));
const { output, report } = hush(sliced, { level: 'night', startAt: Date.UTC(2026, 11, 23, 21, 45), utcOffsetMinutes: 0, quietHours: [{ start: '22:10', end: '07:00' }] });
const quietLayers = report.layers.map(({ level }) => level !== 'normal');

const text = (bytes: Uint8Array): string => Buffer.from(bytes).toString('latin1');
const bytes = (from: string): Uint8Array => new Uint8Array(Buffer.from(from, 'latin1'));

describe('the proof of a quiet file', () => {
  it('holds for what Hush made, with and without a wait', () => {
    const proof = proveFile(sliced, output, quietLayers);
    expect(proof).toMatchObject({ ok: true, violations: [], givesBack: true, waitSeconds: null });
    expect(proof.moves).toBeGreaterThan(20_000);
    expect(proof.changed).toBeGreaterThan(1000);

    const waiting = proveFile(sliced, withWait(output, 3600, report.after.time), quietLayers);
    expect(waiting).toMatchObject({ ok: true, violations: [], givesBack: true, waitSeconds: 3600, changed: proof.changed });
    expect(waiting.added).toBeGreaterThan(proof.added + 3600 / 5);
    expect(proofLines(waiting, (s) => `${s} s`)[0]).toBe('It first stands still for 3600 s with the heaters off, and does nothing else in that time.');
  });

  it.each([
    ['a coordinate', (quiet: string) => quiet.replace(/^(G1 X)(\d+)(.* E\S+)$/m, (_, head: string, x: string, rest: string) => `${head}${Number(x) + 5}${rest}`)],
    ['the amount of plastic', (quiet: string) => quiet.replace(/^(G1 X\S+ Y\S+ E)\.(\d+)$/m, '$11.$2')],
    ['a temperature', (quiet: string) => quiet.replace(/^(M10[49] .*S)2\d\d/m, '$1290')],
    ['a speed raised above the sliced one', (quiet: string) => quiet.replace(/F(\d+)( ; hush F=(\d+))$/m, (_, _f: string, mark: string, was: string) => `F${Number(was) * 2}${mark}`)],
  ])('fails when %s is changed', (_, tamper) => {
    const changed = tamper(text(output));
    expect(changed).not.toBe(text(output));
    const proof = proveFile(sliced, bytes(changed), quietLayers);
    expect(proof.ok).toBe(false);
    expect(proof.violations.length).toBeGreaterThan(0);
  });

  it('fails when a wait does more than wait, or not as long as it says', () => {
    const waiting = text(withWait(output, 600, report.after.time));
    const heats = proveFile(sliced, bytes(waiting.replace('TURN_OFF_HEATERS ; hush+', 'M104 S250 ; hush+')), quietLayers);
    expect(heats).toMatchObject({ ok: false, violations: [{ code: 'wait-does-more', message: 'The wait has a line that does more than wait: "M104 S250".' }] });
    const shorter = proveFile(sliced, bytes(waiting.replace('G4 P5000 ; hush+\n', '')), quietLayers);
    expect(shorter).toMatchObject({ ok: false, violations: [{ code: 'wait-length' }] });
  });
});
