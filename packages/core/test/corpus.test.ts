/**
 * Checks on real sliced files. The files are third-party prints kept outside git in
 * `corpus/dryrun` at the repository root; nothing from them is stored in this package.
 * Without that folder this file fails, so a green run always means the real files passed.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { indexGcode } from '@u1-hush/sim';
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { openPrintFile, savePrintFile } from '../src/container.js';
import { hush } from '../src/hush.js';
import { checkInvariants } from '../src/invariants.js';
import { LEVELS } from '../src/levels.js';
import { isHushed } from '../src/marker.js';
import { md5Hex } from '../src/md5.js';
import { decodePlan, encodePlan, planTimeline } from '../src/plan.js';
import { rewrite } from '../src/rewrite.js';
import { unhush } from '../src/unhush.js';
import { readZip } from '../src/zip.js';
import type { LayerLevel } from '../src/types.js';

const CORPUS = fileURLToPath(new URL('../../../corpus/dryrun/', import.meta.url));
const present = existsSync(CORPUS);
const names = present ? readdirSync(CORPUS).sort() : [];
const gcodeFiles = names.filter((n) => n.toLowerCase().endsWith('.gcode'));
const threeMfFiles = names.filter((n) => n.toLowerCase().endsWith('.3mf'));

const LONG = 180_000;
const levels = ['evening', 'night', 'silent'] as const;
const plans: Array<[string, (i: number, n: number) => boolean]> = [
  ['every layer', () => true],
  ['every other layer', (i) => i % 2 === 1],
  ['the middle third', (i, n) => i >= Math.floor(n / 3) && i < Math.floor((2 * n) / 3)],
];

function load(name: string): Uint8Array {
  return new Uint8Array(readFileSync(`${CORPUS}${name}`));
}

function same(a: Uint8Array, b: Uint8Array): boolean {
  return Buffer.from(a.buffer, a.byteOffset, a.length).equals(Buffer.from(b.buffer, b.byteOffset, b.length));
}

function latin1(data: Uint8Array): string {
  return Buffer.from(data.buffer, data.byteOffset, data.length).toString('latin1');
}

describe('corpus', () => {
  it('is present', () => {
    if (!present || gcodeFiles.length === 0) {
      throw new Error(
        `The sample prints are missing: expected .gcode files in ${CORPUS}. They are third-party files kept outside git; ` +
          'copy them there to run the corpus checks. The other test files do not need them.',
      );
    }
    expect(gcodeFiles.length).toBeGreaterThan(0);
  });

  for (const name of gcodeFiles) {
    describe(name, () => {
      it(
        'is rewritten within the invariants and restored byte for byte, at every level and plan',
        () => {
          const source = load(name);
          const index = indexGcode(source);
          expect(index.layers.length).toBeGreaterThan(0);
          expect(isHushed(source)).toBe(false);
          for (const level of levels) {
            for (const [planName, pick] of plans) {
              for (const protectSurface of [true, false]) {
                const where = `${level}, ${planName}, protectSurface ${protectSurface}`;
                const quietLayers = index.layers.map((_, i) => pick(i, index.layers.length));
                const layerLevels: LayerLevel[] = quietLayers.map((q) => (q ? LEVELS[level] : null));
                const { output, edits } = rewrite(source, index, layerLevels, { protectSurface });
                expect(edits.linesChanged, where).toBeGreaterThan(0);
                const report = checkInvariants(source, output, { index, quietLayers });
                expect(report.violations, where).toEqual([]);
                expect(report.ok, where).toBe(true);
                expect(report.checked.changedLines, where).toBe(edits.linesChanged);
                expect(report.checked.insertedLines, where).toBe(edits.linesInserted);
                // Without the index the checker finds the layers by itself.
                if (protectSurface) expect(checkInvariants(source, output).violations, where).toEqual([]);
                expect(same(unhush(output), source), `${where}: round trip`).toBe(true);
              }
            }
          }
        },
        LONG,
      );

      it(
        'goes through hush with the real simulator at every level',
        () => {
          const source = load(name);
          let previous = 0;
          for (const level of levels) {
            const result = hush(source, { level });
            const report = result.report;
            expect(result.after.layers.length, level).toBe(result.before.layers.length);
            expect(report.before.time, level).toBeGreaterThan(0);
            // Caps only ever slow a print down, and each level is slower than the one before.
            expect(report.after.time, level).toBeGreaterThanOrEqual(report.before.time);
            expect(report.after.time, level).toBeGreaterThanOrEqual(previous);
            previous = report.after.time;
            expect(result.after.total.peakVelocity, level).toBeLessThanOrEqual(result.before.total.peakVelocity + 1e-6);
            expect(report.layers.every((l) => l.level === report.policy.id), level).toBe(true);
            const quietLayers = report.layers.map(() => true);
            expect(checkInvariants(source, result.output, { index: result.before.index, quietLayers }).violations, level).toEqual([]);
            expect(same(unhush(result.output), source), `${level}: round trip`).toBe(true);
            // The rewritten file indexes to the same layers, shifted only by what was added.
            for (let i = 0; i < result.before.layers.length; i++) {
              expect(result.after.layers[i]?.z, `${level}: z of layer ${i}`).toBe(result.before.layers[i]?.z);
            }
            const timeline = planTimeline(report);
            expect(decodePlan(encodePlan(timeline)), level).toEqual(timeline);
          }
        },
        LONG,
      );

      it(
        'follows quiet hours that open half-way through the print',
        () => {
          const source = load(name);
          const startAt = Date.UTC(2026, 11, 21, 15, 30);
          const utcOffsetMinutes = 330;
          const sliced = hush(source, { level: 'night', startAt, utcOffsetMinutes, quietHours: [{ start: '03:00', end: '03:01' }], marginMinutes: 0 });
          // Nothing is quiet at 03:00 unless the print runs that long; use its real length to place the window.
          const half = startAt + (sliced.report.before.time / 2) * 1000;
          const hhmm = (ms: number): string => {
            const d = new Date(ms + utcOffsetMinutes * 60_000);
            return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
          };
          const window = { start: hhmm(half), end: hhmm(half + 8 * 3600_000) };
          const result = hush(source, { level: 'night', startAt, utcOffsetMinutes, quietHours: [window], marginMinutes: 0 });
          const report = result.report;
          const quietLayers = report.layers.map((l) => l.level !== 'normal');
          expect(quietLayers.some(Boolean)).toBe(true);
          expect(report.layers[report.layers.length - 1]?.level).toBe('night');
          expect(checkInvariants(source, result.output, { index: result.before.index, quietLayers }).violations).toEqual([]);
          expect(same(unhush(result.output), source)).toBe(true);
          if (quietLayers.some((q) => !q)) {
            expect(report.switches).toHaveLength(1);
            expect(report.after.time).toBeLessThan(hush(source, { level: 'night' }).report.after.time);
          }
          // Running Hush on its own output gives the same file again.
          const again = hush(result.output, { level: 'night', startAt, utcOffsetMinutes, quietHours: [window], marginMinutes: 0 });
          expect(same(again.output, result.output)).toBe(true);
        },
        LONG,
      );
    });
  }

  for (const name of threeMfFiles) {
    it(
      `${name}: is opened, made quiet and repacked with only the plate, its .md5 and its prediction changed`,
      () => {
        const archive = load(name);
        const file = openPrintFile(archive, name);
        expect(file.kind).toBe('gcode3mf');
        expect(file.plates.length).toBeGreaterThan(0);
        const before = unzipSync(archive);

        const replaced = new Map<string, Uint8Array>();
        const predictedSeconds = new Map<string, number>();
        for (const plate of file.plates) {
          // The slicer's own checksum is an independent check of the MD5 written here.
          const stored = before[`Metadata/${plate.name}.md5`];
          if (stored) expect(latin1(stored)).toBe(md5Hex(plate.gcode, true));
          const result = hush(plate.gcode, { level: 'night' });
          expect(checkInvariants(plate.gcode, result.output, { index: result.before.index }).violations).toEqual([]);
          replaced.set(plate.name, result.output);
          predictedSeconds.set(plate.name, result.report.after.time);
        }

        const saved = savePrintFile(archive, file, replaced, { predictedSeconds });
        const after = unzipSync(saved);
        expect(Object.keys(after)).toEqual(Object.keys(before));

        const changed = new Set<string>(['Metadata/slice_info.config']);
        for (const [plateName, output] of replaced) {
          const member = `Metadata/${plateName}`;
          changed.add(member);
          changed.add(`${member}.md5`);
          expect(same(after[member] as Uint8Array, output), member).toBe(true);
          const digest = latin1(after[`${member}.md5`] as Uint8Array);
          expect(digest).toBe(createHash('md5').update(output).digest('hex').toUpperCase());
          expect(digest).toMatch(/^[0-9A-F]{32}$/);
        }

        // Every other member occupies exactly the bytes it did before, headers included.
        const rawBefore = readZip(archive);
        const rawAfter = readZip(saved);
        expect(rawAfter.entries.map((e) => e.name)).toEqual(rawBefore.entries.map((e) => e.name));
        for (const entry of rawBefore.entries) {
          if (changed.has(entry.name)) continue;
          const now = rawAfter.entries.find((e) => e.name === entry.name);
          expect(now, entry.name).toBeDefined();
          if (!now) continue;
          expect(same(saved.subarray(now.localOffset, now.rawEnd), archive.subarray(entry.localOffset, entry.rawEnd)), entry.name).toBe(true);
          expect(same(after[entry.name] as Uint8Array, before[entry.name] as Uint8Array), entry.name).toBe(true);
        }

        // In slice_info.config only the digits of the prediction differ.
        const infoBefore = before['Metadata/slice_info.config'];
        const infoAfter = after['Metadata/slice_info.config'];
        if (infoBefore && infoAfter) {
          const pattern = /(<metadata\s+key="prediction"\s+value=")\d+(")/g;
          expect(latin1(infoAfter).replace(pattern, '$1#$2')).toBe(latin1(infoBefore).replace(pattern, '$1#$2'));
          const seconds = Math.round(predictedSeconds.get(file.plates[0]?.name ?? '') ?? -1);
          expect(latin1(infoAfter)).toContain(`key="prediction" value="${seconds}"`);
          expect(latin1(infoAfter)).not.toBe(latin1(infoBefore));
        }

        const reopened = openPrintFile(saved, name);
        expect(reopened.plates.map((p) => p.name)).toEqual(file.plates.map((p) => p.name));
        for (const plate of reopened.plates) {
          expect(same(plate.gcode, replaced.get(plate.name) as Uint8Array), plate.name).toBe(true);
          const original = file.plates.find((p) => p.name === plate.name);
          expect(same(unhush(plate.gcode), original?.gcode as Uint8Array), `${plate.name}: round trip`).toBe(true);
        }
      },
      LONG,
    );
  }
});
