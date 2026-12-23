/**
 * Checks on real sliced files. `fixtures` (in git, our own prints, from Snapmaker Orca and from
 * OrcaSlicer) is always checked and this file fails without it. The third-party prints in `corpus/dryrun` and our larger set in
 * `corpus/hush` are kept outside git; they are checked too when they are there, so a run on a
 * machine that has them covers them, and CI covers the committed ones.
 *
 * Each file takes seconds, so the files are dealt out to the `corpus-*.test.ts` files next to
 * this one, which vitest runs side by side.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { indexGcode, simulate } from '@u1-hush/sim';
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { openPrintFile, savePrintFile } from '../src/container.js';
import { hush } from '../src/hush.js';
import { checkInvariants } from '../src/invariants.js';
import { LEVELS, ownLimits } from '../src/levels.js';
import { isHushed } from '../src/marker.js';
import { md5Hex } from '../src/md5.js';
import { rewrite } from '../src/rewrite.js';
import { unhush } from '../src/unhush.js';
import { readZip } from '../src/zip.js';
import type { HushOptions, LayerLevel } from '../src/types.js';
import { atMost, checkResult, fasterThanSliced, latin1, same, speeds, unsmoothed } from './check-result.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SOURCES = ['fixtures/corpus/', 'fixtures/orcaslicer/', 'corpus/dryrun/', 'corpus/hush/'];
const COMMITTED = SOURCES[0] as string;

interface SampleFile {
  dir: string;
  name: string;
  path: string;
}

/** Files of each folder that is there; a file already listed (same name and size) is not listed again. */
function listFiles(): SampleFile[] {
  const seen = new Set<string>();
  const out: SampleFile[] = [];
  for (const dir of SOURCES) {
    if (!existsSync(`${ROOT}${dir}`)) continue;
    for (const name of readdirSync(`${ROOT}${dir}`).sort()) {
      const lower = name.toLowerCase();
      if (!lower.endsWith('.gcode') && !lower.endsWith('.3mf')) continue;
      const path = `${ROOT}${dir}${name}`;
      const key = `${name}:${statSync(path).size}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ dir, name, path });
    }
  }
  return out;
}

export const PARTS = 4;

const all = listFiles();
const gcodeFiles = all.filter((f) => f.name.toLowerCase().endsWith('.gcode'));
const threeMfFiles = all.filter((f) => f.name.toLowerCase().endsWith('.3mf'));

const LONG = 300_000;
const levels = ['evening', 'night', 'silent'] as const;
const plans: Array<[string, (i: number, n: number) => boolean]> = [
  ['every layer', () => true],
  ['every other layer', (i) => i % 2 === 1],
  ['the middle third', (i, n) => i >= Math.floor(n / 3) && i < Math.floor((2 * n) / 3)],
];
const START_AT = Date.UTC(2026, 11, 21, 15, 30);
const UTC_OFFSET = 330;

function load(path: string): Uint8Array {
  return new Uint8Array(readFileSync(path));
}

/** Quiet hours that open half-way through the print as sliced and run past its end. */
function halfWayWindow(slicedSeconds: number): { start: string; end: string } {
  const half = START_AT + (slicedSeconds / 2) * 1000;
  const hhmm = (ms: number): string => {
    const d = new Date(ms + UTC_OFFSET * 60_000);
    return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  };
  return { start: hhmm(half), end: hhmm(half + 8 * 3600_000) };
}

/** The files of one part, from the largest down, so that every part gets its share of the large ones. */
function share(files: SampleFile[], part: number): SampleFile[] {
  const sizes = new Map(files.map((f) => [f, statSync(f.path).size]));
  return [...files].sort((a, b) => (sizes.get(b) as number) - (sizes.get(a) as number)).filter((_, i) => i % PARTS === part);
}

export function samplePrintTests(): void {
  it('has the committed sample prints', () => {
    const committed = gcodeFiles.filter((f) => f.dir === COMMITTED);
    if (committed.length === 0) {
      throw new Error(`The committed sample prints are missing: expected .gcode files in ${ROOT}${COMMITTED}.`);
    }
    expect(threeMfFiles.some((f) => f.dir === COMMITTED)).toBe(true);
  });

  it('puts the end-of-print park of a one-toolhead print under its own reason, not under tool changes', () => {
    const source = load(`${ROOT}${COMMITTED}box-1t-pla.gcode`);
    expect(indexGcode(source).toolChanges.length).toBe(0);
    const reasons = hush(source, { level: 'night' }).report.aboveCaps.map((g) => g.reason);
    expect(reasons).toContain('print-end-park');
    expect(reasons).not.toContain('tool-change');
  });
}

export function corpusTests(part: number): void {
  for (const { dir, name, path } of share(gcodeFiles, part)) {
    describe(`${dir}${name}`, () => {
      it(
        'is rewritten within the invariants and restored byte for byte, at every level and plan',
        () => {
          const source = load(path);
          const index = indexGcode(source);
          expect(index.layers.length).toBeGreaterThan(0);
          expect(isHushed(source)).toBe(false);
          // A part of a print can have nothing above the caps (the walls of a vase at Evening),
          // but the checks below must not all pass on unchanged files.
          let changed = 0;
          for (const level of levels) {
            for (const [planName, pick] of plans) {
              for (const protectSurface of [true, false]) {
                const where = `${level}, ${planName}, protectSurface ${protectSurface}`;
                const quietLayers = index.layers.map((_, i) => pick(i, index.layers.length));
                const layerLevels: LayerLevel[] = quietLayers.map((q) => (q ? LEVELS[level] : null));
                const { output, edits } = rewrite(source, index, layerLevels, { protectSurface });
                changed += edits.linesChanged;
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
          expect(changed).toBeGreaterThan(0);
        },
        LONG,
      );

      it(
        'never makes a move or a corner faster than sliced, at every level and plan',
        () => {
          const source = load(path);
          const index = indexGcode(source);
          const sliced = speeds(source);
          for (const level of levels) {
            for (const [planName, pick] of plans) {
              for (const protectSurface of [true, false]) {
                const layerLevels: LayerLevel[] = index.layers.map((_, i) => (pick(i, index.layers.length) ? LEVELS[level] : null));
                const { output } = rewrite(source, index, layerLevels, { protectSurface });
                expect(fasterThanSliced(sliced, speeds(output)), `${level}, ${planName}, protectSurface ${protectSurface}`).toEqual([]);
              }
            }
          }
        },
        LONG,
      );

      it(
        'goes through hush at every level for the whole print, quiet hours and an A/B test',
        () => {
          const source = load(path);
          let previous = 0;
          let window: { start: string; end: string } | null = null;
          for (const level of levels) {
            const whole = hush(source, { level });
            checkResult(source, whole, `${level}, whole print`);
            const report = whole.report;
            expect(report.before.time, level).toBeGreaterThan(0);
            // Caps only ever slow a print down, and each level is slower than the one before.
            expect(report.after.time, level).toBeGreaterThanOrEqual(report.before.time);
            expect(report.after.time, level).toBeGreaterThanOrEqual(previous);
            previous = report.after.time;
            expect(report.layers.every((l) => l.level === report.policy.id), level).toBe(true);
            expect(report.protectSurface, level).toBe(false);
            for (let i = 0; i < whole.before.layers.length; i++) {
              expect(whole.after.layers[i]?.z, `${level}: z of layer ${i}`).toBe(whole.before.layers[i]?.z);
            }

            window ??= halfWayWindow(report.before.time);
            const options: HushOptions = { level, startAt: START_AT, utcOffsetMinutes: UTC_OFFSET, quietHours: [window], marginMinutes: 0 };
            const partial = hush(source, options);
            checkResult(source, partial, `${level}, quiet hours`);
            const quiet = partial.report.layers.map((l) => l.level !== 'normal');
            expect(quiet.some(Boolean), level).toBe(true);
            expect(quiet[quiet.length - 1], level).toBe(true);
            if (quiet.some((q) => !q)) {
              expect(partial.report.switches, level).toHaveLength(1);
              expect(partial.report.protectSurface, level).toBe(true);
              expect(partial.report.after.time, level).toBeLessThan(report.after.time);
            }
            // Running Hush on its own output gives the same file again.
            expect(same(hush(partial.output, options).output, partial.output), `${level}: hush twice`).toBe(true);

            const ab = hush(source, { level, abTest: true });
            checkResult(source, ab, `${level}, A/B test`);
            const blocks = ab.report.abBlocks ?? [];
            const fewBlocks = ab.report.warnings.some((w) => w.code === 'ab-test-few-blocks');
            expect(fewBlocks, `${level}: ${blocks.length} blocks`).toBe(blocks.length < 8 && blocks.some((b) => b.quiet));
            // The meter needs four pairs. A print of 15 minutes and 40 layers has to give them; a flat one with few, long layers cannot.
            const evenShare = (wanted: boolean): number => {
              const of = blocks.filter((b) => b.quiet === wanted).flatMap((b) => Array.from({ length: b.lastLayer - b.firstLayer + 1 }, (_, i) => b.firstLayer + i));
              return of.filter((layer) => layer % 2 === 0).length / of.length;
            };
            const minutes = ab.report.layers.slice(2).reduce((sum, l) => sum + l.endTime - l.startTime, 0) / 60;
            if (minutes >= 15 && ab.report.layers.length >= 40) {
              expect(blocks.length, `${level}: ${minutes.toFixed(0)} min`).toBeGreaterThanOrEqual(8);
              // Infill turns from layer to layer, which alone changes the sound, so neither kind of block may favour one direction.
              expect(Math.abs(evenShare(true) - evenShare(false)), `${level}: odd and even layers`).toBeLessThan(0.2);
            }
          }
        },
        LONG,
      );

      it(
        'takes two levels in one night, a finish time, own limits and the light off, and is never faster for it',
        () => {
          const source = load(path);
          const allowed = atMost(speeds(source), speeds(unsmoothed(source)));
          const total = hush(source, { level: 'evening' }).report.before.time;
          const at = (share: number): string => halfWayWindow(total * 2 * share).start;
          const base: Omit<HushOptions, 'level'> = { startAt: START_AT, utcOffsetMinutes: UTC_OFFSET, marginMinutes: 0, lightOff: true };
          const two: HushOptions = {
            ...base,
            level: 'silent',
            quietHours: [{ start: at(0.3), end: at(0.6), level: 'evening' }, { start: at(0.6), end: at(8) }],
          };
          const full = hush(source, two);
          const cost = full.report.timeAddedSeconds;
          const runs: Array<[string, HushOptions]> = [
            ['two levels', two],
            ['two levels, in time', { ...two, finishBy: START_AT + (total + cost / 3) * 1000 }],
            ['own limits', { ...base, level: ownLimits('silent', { travelSpeed: 260, printSpeed: 70, accel: 3300, partFanMax: 0.5, avoidSpeeds: [{ from: 45, to: 65 }, { from: 180, to: 280 }] }) }],
            ['own limits, in time', { ...base, level: ownLimits('night', { travelSpeed: 150, avoidSpeeds: [{ from: 90, to: 160 }] }), finishBy: START_AT + (total + cost / 4) * 1000 }],
          ];
          for (const [what, options] of runs) {
            const result = hush(source, options);
            checkResult(source, result, what);
            expect(result.report.layers.some((l) => l.level !== 'normal') || cost <= 120, what).toBe(true);
            // A vase gains so little that there is nothing to loosen.
            if (options.finishBy !== undefined && cost > 120) {
              expect(result.report.finishBy, what).toMatchObject({ met: true, loosened: true });
              expect(result.report.after.finishAt, what).toBeGreaterThan(options.finishBy - Math.max(30, total * 0.02) * 1000);
            }
            expect(fasterThanSliced(allowed, speeds(result.output)), what).toEqual([]);
          }
        },
        LONG,
      );
    });
  }

  for (const { dir, name, path } of share(threeMfFiles, part)) {
    it(
      `${dir}${name}: is opened, made quiet and repacked with only the plate, its .md5 and its prediction changed`,
      () => {
        const archive = load(path);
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
}
