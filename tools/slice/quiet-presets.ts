/**
 * Writes the quiet process presets, presets/<slicer>/<level>/*.json: every process preset the
 * slicer ships for the U1, once per Hush level.
 *
 *   docker create --name orca u1-hush-slice && docker cp orca:/opt/orca/resources/profiles <folder> && docker rm orca
 *   bun tools/slice/quiet-presets.ts snapmaker-orca <folder>
 *
 * For `orcaslicer` the same with the image of orcaslicer.Dockerfile. Its U1 presets have other
 * names than Snapmaker Orca's, and a preset only loads in a slicer that has its parent.
 *
 * A preset names its stock parent and holds only the settings that are above the level's caps, so
 * everything else keeps following the slicer's own preset. Same shape as the slicer's `Preset::save`.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LEVELS } from '../../packages/core/src/levels';
import { ACCELERATION_SETTINGS, PRINT_SPEED_SETTINGS, SHARE_SETTINGS } from '../../packages/core/src/preset';

type Preset = Record<string, string | string[]>;

/** A file each slicer wrote with its stock U1 profile. */
const SLICED = { 'snapmaker-orca': 'corpus/box-1t-pla.gcode', orcaslicer: 'orcaslicer/box-1t-pla.gcode' };

const [slicer, profiles] = process.argv.slice(2) as [keyof typeof SLICED, string];
if (!profiles || !(slicer in SLICED)) throw new Error('bun tools/slice/quiet-presets.ts snapmaker-orca|orcaslicer <resources/profiles>');
const root = join(import.meta.dir, '../..');
const json = (path: string): any => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
const vendor = json(join(profiles, 'Snapmaker.json')) as { version: string; process_list: Array<{ name: string; sub_path: string }> };
const pathOf = new Map(vendor.process_list.map((entry) => [entry.name, entry.sub_path]));

function resolve(name: string): Preset {
  const own = json(join(profiles, 'Snapmaker', pathOf.get(name)!)) as Preset;
  return typeof own.inherits === 'string' && own.inherits !== '' ? { ...resolve(own.inherits), ...own } : own;
}

// The slicer writes every setting it used into the G-code. That is where the ones come from that no
// preset of the chain sets, because the slicer's built-in default is in force. OrcaSlicer writes a
// value for each toolhead; a built-in default is the same for all of them.
const builtIn: Preset = {};
for (const [, key, value] of readFileSync(join(root, 'fixtures', SLICED[slicer]), 'utf8').matchAll(/^; ([a-z0-9_]+) = (.*)$/gm)) {
  const values = value!.trim().split(',');
  builtIn[key!] = values.every((one) => one === values[0]) ? values[0]! : value!.trim();
}

/** A share ("50%") stays: it follows the setting it is a share of. */
function capped(value: string | string[], cap: number): string | string[] | null {
  if (Array.isArray(value)) return value.some((v) => Number(v) > cap) ? value.map((v) => String(Math.min(Number(v), cap))) : null;
  if (value.endsWith('%')) return null;
  if (!Number.isFinite(Number(value))) throw new Error(`"${value}" is not a plain number`);
  return Number(value) > cap ? String(cap) : null;
}

const stock = vendor.process_list.map((entry) => entry.name).filter((name) => name.includes('@Snapmaker U1 ('));
const out = join(root, 'presets', slicer);
const unknown = new Set<string>();
rmSync(out, { recursive: true, force: true });
for (const id of ['evening', 'night', 'silent'] as const) {
  const level = LEVELS[id];
  mkdirSync(join(out, id), { recursive: true });
  for (const parent of stock) {
    const base = { ...builtIn, ...resolve(parent) };
    const name = `Hush ${level.label} ${parent}`;
    // 0 is "as fast as the travel speed", which is over any cap.
    const preset: Preset = { type: 'process', name, inherits: parent, from: 'User', version: vendor.version, print_settings_id: name, travel_speed_z: String(level.zVelocity) };
    const settings = [
      [['travel_speed', ...SHARE_SETTINGS.travelSpeed], level.travelSpeed],
      [[...PRINT_SPEED_SETTINGS, ...SHARE_SETTINGS.printSpeed], level.printSpeed],
      [[...ACCELERATION_SETTINGS, ...SHARE_SETTINGS.accel], level.accel],
    ] as const;
    for (const [keys, cap] of settings) {
      for (const key of keys) {
        const value = base[key];
        if (value === undefined) {
          unknown.add(key);
          continue;
        }
        const lower = capped(value, cap!);
        if (lower !== null) preset[key] = lower;
      }
    }
    writeFileSync(join(out, id, `${name}.json`), `${JSON.stringify(preset, null, 4)}\n`);
  }
}
console.log(`${stock.length} presets for each of 3 levels, from the profiles ${vendor.version}. Settings this slicer does not have: ${[...unknown].join(', ') || 'none'}`);
