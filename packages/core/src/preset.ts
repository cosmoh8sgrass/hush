import type { SliceAdvice } from './advice.js';
import type { HushResult, QuietPolicy } from './types.js';

/** Settings of a process preset that are a speed of printing, mm/s. */
export const PRINT_SPEED_SETTINGS = [
  'outer_wall_speed', 'inner_wall_speed', 'sparse_infill_speed', 'internal_solid_infill_speed', 'top_surface_speed', 'gap_infill_speed',
  'support_speed', 'support_interface_speed', 'bridge_speed', 'ironing_speed', 'initial_layer_speed', 'initial_layer_infill_speed',
  'overhang_1_4_speed', 'overhang_2_4_speed', 'overhang_3_4_speed', 'overhang_4_4_speed', 'overhang_totally_speed', 'skirt_speed', 'wipe_tower_max_purge_speed',
];
/** Settings of a process preset that are an acceleration, mm/s². */
export const ACCELERATION_SETTINGS = [
  'default_acceleration', 'outer_wall_acceleration', 'inner_wall_acceleration', 'top_surface_acceleration', 'initial_layer_acceleration', 'travel_acceleration',
];
/** The same three kinds, where most profiles state a share of another setting ("50%") and a few a number. */
export const SHARE_SETTINGS = {
  printSpeed: ['small_perimeter_speed', 'internal_bridge_speed'],
  travelSpeed: ['initial_layer_travel_speed'],
  accel: ['sparse_infill_acceleration', 'internal_solid_infill_acceleration', 'bridge_acceleration', 'initial_layer_travel_acceleration'],
} as const;

/** Settings of a filament. The slicer lists those that were changed right behind the ones of the process. */
const OF_A_FILAMENT = /^(filament|fan|slow_down|close_fan|full_fan|overhang_fan|reduce_fan)_|_fan_speed$|_plate_temp|^(nozzle|chamber|idle)_temperature|pressure_advance/;

/** What the profiles in Snapmaker Orca 2.4.3 say. The slicer wants a version it can read, and compares nothing else. */
const PROFILE_VERSION = '02.03.09.00';

export interface SlicerPreset {
  name: string;
  /** A process preset as the slicer saves one, for File, Import, Import Configs. */
  json: string;
}

interface PresetWishes {
  name: string;
  /** Speeds and accelerations to keep under, or none for a preset as fast as the file. */
  limits?: Pick<QuietPolicy, 'printSpeed' | 'travelSpeed' | 'accel' | 'zVelocity'>;
  advice?: readonly SliceAdvice[];
}

/** Every number of a setting under the cap, or null when it is already. Shares ("50%") follow the setting they are a share of. */
function capped(value: string | undefined, cap: number | null): string | null {
  if (value === undefined || cap === null) return null;
  const numbers = value.split(',');
  if (!numbers.some((number) => Number(number) > cap)) return null;
  return numbers.map((number) => (Number(number) > cap ? String(cap) : number)).join(',');
}

/**
 * OrcaSlicer's presets hold a value for each toolhead and kind of nozzle, and its files only the one
 * in use on each toolhead. A shorter list would be read from the wrong place, so the value of a
 * toolhead is given for all its kinds.
 */
function perNozzle(config: Readonly<Record<string, string>>, value: string): string {
  if (config['print_extruder_id'] === undefined) return value;
  const kinds = (config['extruder_variant_list']?.match(/"[^"]*"/g) ?? []).map((list) => list.split(',').length);
  const values = value.split(',');
  if (values.length !== kinds.length || !values.every((one) => /^[\d.]+%?$/.test(one))) return value;
  return values.flatMap((one, toolhead) => Array.from({ length: kinds[toolhead] as number }, () => one)).join(',');
}

/**
 * The process preset a file was sliced with, changed: the owner's own settings stay. `config` is
 * what the slicer wrote into the file. Null for a file that does not name its preset.
 */
export function slicerPreset(config: Readonly<Record<string, string>>, { name, limits, advice = [] }: PresetWishes): SlicerPreset | null {
  // The process comes first, then the filaments and the printer. A preset of the slicer's own has no parent here: it is the parent.
  const quoted = /^(?:"((?:[^"\\]|\\.)*)"|([^;]*))/.exec(config['inherits_group'] ?? '');
  const parent = quoted?.[1]?.replace(/\\(.)/g, '$1') || quoted?.[2] || config['print_settings_id'];
  if (!parent) return null;
  const preset: Record<string, string> = { type: 'process', name, inherits: parent, from: 'User', version: PROFILE_VERSION, print_settings_id: name };
  for (const key of config['different_settings_to_system']?.split(';') ?? []) {
    if (key === '') break;
    const value = config[key];
    if (value !== undefined && !OF_A_FILAMENT.test(key)) preset[key] = perNozzle(config, value);
  }
  if (limits) {
    // 0 is "as fast as the travel speed".
    const lifts = (config['travel_speed_z'] ?? '0').split(',').map(Number);
    if (limits.zVelocity !== null && lifts.some((lift) => lift === 0 || lift > (limits.zVelocity as number))) preset['travel_speed_z'] = String(limits.zVelocity);
    const cap = (keys: readonly string[], limit: number | null): void => {
      for (const key of keys) {
        const lower = capped(config[key], limit);
        if (lower !== null) preset[key] = perNozzle(config, lower);
      }
    };
    cap(['travel_speed', ...SHARE_SETTINGS.travelSpeed], limits.travelSpeed);
    cap([...PRINT_SPEED_SETTINGS, ...SHARE_SETTINGS.printSpeed], limits.printSpeed);
    cap([...ACCELERATION_SETTINGS, ...SHARE_SETTINGS.accel], limits.accel);
  }
  for (const { preset: kind, set } of advice) if (kind === 'process') Object.assign(preset, set);
  return { name, json: `${JSON.stringify(preset, null, 4)}\n` };
}

export interface OwnPresets {
  /** The owner's profile with the settings that jolt less. Null when there is nothing to advise. */
  advised: SlicerPreset | null;
  /** The same with the limits of the level on top. */
  quiet: SlicerPreset | null;
}

/** The profile a print was sliced with, changed for the next one. */
export function presetsFor({ report, before }: Pick<HushResult, 'report' | 'before'>, advice: SliceAdvice[]): OwnPresets {
  const { config } = before.index.meta;
  const own = config['print_settings_id']?.split(' @')[0];
  // Limits loosened for this print's finish time are no use to the next one.
  const loosened = report.finishBy?.loosened || report.budget?.loosened;
  return {
    advised: advice.some(({ preset }) => preset === 'process') ? slicerPreset(config, { name: `${own}, fewer jolts`, advice }) : null,
    quiet: report.quietSeconds > 0 && !loosened ? slicerPreset(config, { name: `Hush ${report.policy.label} for ${own}`, limits: report.policy, advice }) : null,
  };
}
