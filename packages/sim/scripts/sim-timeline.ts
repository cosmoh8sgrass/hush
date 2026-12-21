/**
 * Per-layer and per-tool-change times of one file, in the shape verify/ compares
 * against the real firmware's batch-mode run.
 *
 *   bun scripts/sim-timeline.ts <file.gcode> [--out <file.json>] [--printer]
 *
 * By default the machine model is U1_MACHINE_BATCH: no heating waits and no buffer
 * restart latency, because Klipper's batch mode has no clock and computes neither.
 * `--printer` switches to the model of a real print (U1_MACHINE).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { U1_MACHINE, U1_MACHINE_BATCH, simulate } from '../src/index.js';

const args = process.argv.slice(2);
let file: string | null = null;
let out: string | null = null;
let printer = false;
for (let i = 0; i < args.length; i++) {
  const arg = args[i] as string;
  if (arg === '--out') out = args[++i] ?? null;
  else if (arg === '--printer') printer = true;
  else if (file === null) file = arg;
}
if (file === null) {
  console.error('usage: sim-timeline.ts <file.gcode> [--out <file.json>] [--printer]');
  process.exit(2);
}

const source = new Uint8Array(readFileSync(file));
const sim = simulate(source, { machine: printer ? U1_MACHINE : U1_MACHINE_BATCH });
const origin = sim.start.time;
const round = (seconds: number): number => Math.round(seconds * 1e4) / 1e4;

const timeline = {
  source: 'hush-sim',
  file: basename(file),
  clock: printer ? 'printer' : 'batch',
  total: round(sim.layers.reduce((sum, layer) => sum + layer.stats.time, 0)),
  layers: sim.layers.map((layer) => ({
    index: layer.index,
    z: layer.z,
    start: round(layer.startTime - origin),
    duration: round(layer.stats.time),
  })),
  toolChanges: sim.toolChanges.map((change) => ({
    layer: change.layer,
    line: change.line,
    from: change.fromTool,
    to: change.toTool,
    start: round(change.startTime - origin),
    duration: round(change.duration),
    dockMotion: round(change.dockTime),
  })),
  warnings: sim.warnings,
};

const text = JSON.stringify(timeline, null, 2) + '\n';
if (out !== null) writeFileSync(out, text);
else process.stdout.write(text);
