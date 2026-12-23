/**
 * Checks on real sliced files. `fixtures` (in git, our own prints) is always checked and
 * this file fails without it. The third-party prints in `corpus/dryrun` and our larger set in
 * `corpus/hush` are kept outside git; they are checked too when they are there, so a run on a
 * machine that has them covers them, and CI covers the committed ones.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { U1_MACHINE, U1_MACHINE_BATCH, indexGcode, simulate } from '../src/index.js';
import type { Simulation } from '../src/index.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SOURCES: Array<{ dir: string; required: boolean }> = [
  { dir: 'fixtures/corpus/', required: true },
  { dir: 'fixtures/orcaslicer/', required: true },
  { dir: 'corpus/dryrun/', required: false },
  { dir: 'corpus/hush/', required: false },
];

/** `.gcode` files of each folder that is there; a file already listed (same name and size) is not listed again. */
function listFiles(): Array<{ dir: string; name: string; path: string }> {
  const seen = new Set<string>();
  const out: Array<{ dir: string; name: string; path: string }> = [];
  for (const { dir } of SOURCES) {
    if (!existsSync(`${ROOT}${dir}`)) continue;
    for (const name of readdirSync(`${ROOT}${dir}`).sort()) {
      if (!name.toLowerCase().endsWith('.gcode')) continue;
      const path = `${ROOT}${dir}${name}`;
      const key = `${name}:${statSync(path).size}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ dir, name, path });
    }
  }
  return out;
}

const files = listFiles();

/**
 * What Snapmaker's own firmware (u1-klipper ec74215, run in batch mode by `verify/`) took from
 * the first layer to the end of the last one. `bytes` pins the exact file the run was made on.
 */
const FIRMWARE: Record<string, { bytes: number; layers: number; toolChanges: number; seconds: number }> = {
  'bed-for-late-interface-orca-2.4.1.gcode': { bytes: 3288168, layers: 60, toolChanges: 2, seconds: 1461.3798 },
  'helado-pipewrx-orca-2.4.1.gcode': { bytes: 3710550, layers: 60, toolChanges: 18, seconds: 2209.4824 },
  'ring-orcaslicer-2.4.2.gcode': { bytes: 715709, layers: 15, toolChanges: 0, seconds: 5652.6621 },
  'sign-orca-2.4.1.gcode': { bytes: 1138089, layers: 15, toolChanges: 15, seconds: 7107.6293 },
  'tower-right-edge-orca-2.5.0-alpha.gcode': { bytes: 1152057, layers: 15, toolChanges: 15, seconds: 7140.2089 },
};
// The firmware run stops the head once or twice per file where the simulator does not (a TMC
// driver's phase-offset pause, which in batch mode lands on a 4096-byte read boundary of the
// harness input; see the README). The largest such stop in these files costs 0.056 s.
const FIRMWARE_TOLERANCE = 0.1;

function load(path: string): Uint8Array {
  return new Uint8Array(readFileSync(path));
}

function timeline(sim: Simulation): string {
  return JSON.stringify({ total: sim.total, start: sim.start, layers: sim.layers, end: sim.end, toolChanges: sim.toolChanges, warnings: sim.warnings });
}

describe('corpus', () => {
  it('has the committed sample prints', () => {
    const committed = files.filter((f) => f.dir === 'fixtures/corpus/');
    if (committed.length === 0) {
      throw new Error(`The committed sample prints are missing: expected .gcode files in ${ROOT}fixtures/corpus/.`);
    }
    expect(committed.length).toBeGreaterThan(0);
  });

  for (const { dir, name, path } of files) {
    describe(`${dir}${name}`, () => {
      const source = load(path);
      const index = indexGcode(source);
      const printer = simulate(source, { machine: U1_MACHINE, index });
      const batch = simulate(source, { machine: U1_MACHINE_BATCH, index });

      it('is a U1 file the index understands', () => {
        expect(index.meta.isU1).toBe(true);
        expect(index.meta.slicer).not.toBeNull();
        expect(index.byteLength).toBe(source.length);
      });

      it('has as many layers as the slicer declared, contiguous from start block to end block', () => {
        expect(index.meta.declaredLayers).not.toBeNull();
        expect(index.layers).toHaveLength(index.meta.declaredLayers!);
        // Each layer is higher than the one before, except that a print sequenced by object
        // starts again at the first layer for each object, and a spiral vase ends with a
        // finishing pass at the height of its top layer.
        const byObject = index.meta.config['print_sequence'] === 'by object';
        const spiral = index.meta.config['spiral_mode'] === '1';
        const firstZ = index.layers[0]!.z;
        let at = index.startBlock.byteEnd;
        let line = index.layers[0]!.lineStart;
        let z = 0;
        for (const layer of index.layers) {
          expect(layer.byteStart).toBe(at);
          expect(layer.lineStart).toBe(line);
          expect(layer.byteEnd).toBeGreaterThan(layer.byteStart);
          const top = layer.index === index.layers.length - 1;
          if (byObject && layer.z < z) expect(layer.z).toBe(firstZ);
          else if (spiral && top) expect(layer.z).toBeGreaterThanOrEqual(z);
          else expect(layer.z).toBeGreaterThan(z);
          expect(layer.height).toBeGreaterThan(0);
          at = layer.byteEnd;
          line = layer.lineEnd;
          z = layer.z;
        }
        expect(index.endBlock.byteStart).toBe(at);
        expect(index.endBlock.byteEnd).toBe(source.length);
      });

      it('has every tool change inside its layer', () => {
        let tool = index.initialTool;
        for (const change of index.toolChanges) {
          const layer = index.layers[change.layer]!;
          expect(change.byteStart).toBeGreaterThanOrEqual(layer.byteStart);
          expect(change.byteEnd).toBeLessThanOrEqual(layer.byteEnd);
          expect(change.toolLine.byteStart).toBeGreaterThanOrEqual(change.byteStart);
          expect(change.toolLine.byteEnd).toBeLessThanOrEqual(change.byteEnd);
          expect(change.fromTool).toBe(tool);
          expect(change.toTool).not.toBe(tool);
          tool = change.toTool;
        }
        expect(printer.toolChanges.map((change) => change.line)).toEqual(index.toolChanges.map((change) => change.line));
      });

      it('simulates every layer to a finite, positive time with nothing unknown in it', () => {
        expect(printer.layers).toHaveLength(index.layers.length);
        for (const sim of [printer, batch]) {
          for (const layer of sim.layers) {
            expect(Number.isFinite(layer.stats.time)).toBe(true);
            expect(layer.stats.time).toBeGreaterThan(0);
            expect(layer.stats.peakVelocity).toBeLessThanOrEqual(sim.machine.maxVelocity + 1e-6);
            expect(layer.stats.peakAccel).toBeLessThanOrEqual(sim.machine.maxAccel + 1e-6);
            expect(layer.stats.zPeakVelocity).toBeLessThanOrEqual(sim.machine.maxZVelocity + 1e-6);
          }
          expect(sim.warnings).toEqual([]);
        }
        expect(printer.total.toolChanges).toBe(index.toolChanges.length);
      });

      it('comes within a sane factor of the slicer estimate', () => {
        const estimate = index.meta.slicerEstimateSec;
        expect(estimate).not.toBeNull();
        // The slicer does not count the start block's heating, homing and probing; neither side of
        // this comparison includes it.
        const seconds = printer.total.time - printer.start.time;
        expect(seconds / estimate!).toBeGreaterThan(0.8);
        expect(seconds / estimate!).toBeLessThan(1.25);
      });

      it('gives the same result when run again', () => {
        expect(timeline(simulate(source, { machine: U1_MACHINE }))).toBe(timeline(printer));
        expect(timeline(simulate(source, { machine: U1_MACHINE_BATCH }))).toBe(timeline(batch));
      });

      const firmware = FIRMWARE[name];
      if (firmware) {
        it('agrees with the firmware run in batch mode', () => {
          if (source.length !== firmware.bytes) {
            throw new Error(
              `${name} is ${source.length} bytes, not the ${firmware.bytes} bytes the firmware reference was measured on. ` +
                'Run verify/ on this file and update the FIRMWARE table in this test.',
            );
          }
          expect(batch.layers).toHaveLength(firmware.layers);
          expect(batch.toolChanges).toHaveLength(firmware.toolChanges);
          const seconds = batch.layers.reduce((sum, layer) => sum + layer.stats.time, 0);
          expect(Math.abs(seconds - firmware.seconds)).toBeLessThan(FIRMWARE_TOLERANCE);
        });
      }
    });
  }
});
