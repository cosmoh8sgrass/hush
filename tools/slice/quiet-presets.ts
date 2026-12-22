/**
 * Writes the quiet process presets for Snapmaker Orca, presets/snapmaker-orca/<level>/*.json:
 * every process preset the slicer ships for the U1, once per Hush level.
 *
 *   docker create --name orca u1-hush-slice && docker cp orca:/opt/orca/resources/profiles <folder> && docker rm orca
 *   bun tools/slice/quiet-presets.ts <folder>
 *
 * A preset names its stock parent and holds only the settings that are above the level's caps, so
 * everything else keeps following the slicer's own preset. Same shape as the slicer's `Preset::save`.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LEVELS } from '../../packages/core/src/levels';

type Preset = Record<string, string | string[]>;

const PRINT_SPEEDS = [
  'outer_wall_speed', 'inner_wall_speed', 'sparse_infill_speed', 'internal_solid_infill_speed', 'top_surface_speed', 'gap_infill_speed',
  'support_speed', 'support_interface_speed', 'bridge_speed', 'ironing_speed', 'initial_layer_speed', 'initial_layer_infill_speed',
  'overhang_1_4_speed', 'overhang_2_4_speed', 'overhang_3_4_speed', 'overhang_4_4_speed', 'overhang_totally_speed', 'skirt_speed', 'wipe_tower_max_purge_speed',
];
const ACCELERATIONS = ['default_acceleration', 'outer_wall_acceleration', 'inner_wall_acceleration', 'top_surface_acceleration', 'initial_layer_acceleration', 'travel_acceleration'];

const [profiles] = process.argv.slice(2);
if (!profiles) throw new Error('Where are the profiles? bun tools/slice/quiet-presets.ts <resources/profiles>');
const root = join(import.meta.dir, '../..');
const json = (path: string): any => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
const vendor = json(join(profiles, 'Snapmaker.json')) as { version: string; process_list: Array<{ name: string; sub_path: string }> };
const pathOf = new Map(vendor.process_list.map((entry) => [entry.name, entry.sub_path]));

function resolve(name: string): Preset {
  const own = json(join(profiles!, 'Snapmaker', pathOf.get(name)!)) as Preset;
  return typeof own.inherits === 'string' && own.inherits !== '' ? { ...resolve(own.inherits), ...own } : own;
}

// The slicer writes every setting it used into the G-code. That is where the ones come from that no
// preset of the chain sets, because the slicer's built-in default is in force.
const builtIn: Preset = {};
for (const [, key, value] of readFileSync(join(root, 'fixtures/corpus/box-1t-pla.gcode'), 'utf8').matchAll(/^; ([a-z0-9_]+) = (.*)$/gm)) builtIn[key!] = value!.trim();

function capped(value: string | string[], cap: number): string | string[] | null {
  if (Array.isArray(value)) return value.some((v) => Number(v) > cap) ? value.map((v) => String(Math.min(Number(v), cap))) : null;
  if (!Number.isFinite(Number(value))) throw new Error(`"${value}" is not a plain number`);
  return Number(value) > cap ? String(cap) : null;
}

const stock = vendor.process_list.map((entry) => entry.name).filter((name) => name.includes('@Snapmaker U1 ('));
const out = join(root, 'presets/snapmaker-orca');
rmSync(out, { recursive: true, force: true });
for (const id of ['evening', 'night', 'silent'] as const) {
  const level = LEVELS[id];
  mkdirSync(join(out, id), { recursive: true });
  for (const parent of stock) {
    const base = { ...builtIn, ...resolve(parent) };
    const name = `Hush ${level.label} ${parent}`;
    // 0 is "as fast as the travel speed", which is over any cap.
    const preset: Preset = { type: 'process', name, inherits: parent, from: 'User', version: vendor.version, print_settings_id: name, travel_speed_z: String(level.zVelocity) };
    for (const [keys, cap] of [[['travel_speed'], level.travelSpeed], [PRINT_SPEEDS, level.printSpeed], [ACCELERATIONS, level.accel]] as const) {
      for (const key of keys) {
        const lower = capped(base[key]!, cap!);
        if (lower !== null) preset[key] = lower;
      }
    }
    writeFileSync(join(out, id, `${name}.json`), `${JSON.stringify(preset, null, 4)}\n`);
  }
}
console.log(`${stock.length} presets for each of 3 levels, from Snapmaker's profiles ${vendor.version}`);
