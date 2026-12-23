import { readFileSync } from 'node:fs';
import { indexGcode } from '@u1-hush/sim';
import { describe, expect, it } from 'vitest';
import { LEVELS, ownLimits, sliceAdvice, slicerPreset } from '../src/index.js';

const STOCK = '0.20mm Standard @Snapmaker U1 (0.4 nozzle)';
const { config } = indexGcode(readFileSync(new URL('../../../fixtures/corpus/box-1t-pla.gcode', import.meta.url))).meta;
const settings = (from: Record<string, string>, wishes: Parameters<typeof slicerPreset>[1]): Record<string, string> => JSON.parse(slicerPreset(from, wishes)!.json);

describe('a slicer preset from a print file', () => {
  it('is a child of the preset the file was sliced with, and holds what is over the limits', () => {
    const night = settings(config, { name: 'Hush Night', limits: LEVELS.night });
    expect(night).toMatchObject({ type: 'process', name: 'Hush Night', print_settings_id: 'Hush Night', inherits: STOCK, from: 'User' });
    expect(night).toMatchObject({ travel_speed: '200', inner_wall_speed: '140,140', default_acceleration: '2500', travel_speed_z: '15' });
    // Under the caps, or a share of a setting that is capped.
    for (const key of ['bridge_speed', 'top_surface_acceleration', 'sparse_infill_acceleration']) expect(night[key]).toBeUndefined();
  });

  it('keeps under limits of an owner\'s own', () => {
    const own = settings(config, { name: 'Mine', limits: ownLimits('night', { printSpeed: 90, travelSpeed: null }) });
    expect(own['outer_wall_speed']).toBe('90,90');
    expect(own['travel_speed']).toBeUndefined();
  });

  it('keeps what the owner changed in the slicer, under the caps too, and leaves the filament out', () => {
    // As Snapmaker Orca 2.4.3 writes it for a preset of the owner's own.
    const strong = {
      ...config,
      print_settings_id: 'My strong profile',
      inherits_group: `"${STOCK}";;`,
      different_settings_to_system: 'sparse_infill_density;wall_loops;outer_wall_speed;sparse_infill_acceleration;fan_max_speed;;',
      sparse_infill_density: '20%',
      wall_loops: '3',
      outer_wall_speed: '250',
      sparse_infill_acceleration: '9000',
    };
    expect(settings(strong, { name: 'x' })).toMatchObject({ inherits: STOCK, sparse_infill_density: '20%', wall_loops: '3', outer_wall_speed: '250' });
    expect(settings(strong, { name: 'x' })['fan_max_speed']).toBeUndefined();
    expect(settings(strong, { name: 'x', limits: LEVELS.night })).toMatchObject({ outer_wall_speed: '140', sparse_infill_acceleration: '2500' });
  });

  it('gives OrcaSlicer a value for each toolhead and kind of nozzle, as its own presets have', () => {
    const orca = indexGcode(readFileSync(new URL('../../../fixtures/orcaslicer/duo-2t-pla.gcode', import.meta.url))).meta.config;
    // The file has one value for each toolhead. The owner's third toolhead is slower.
    const mine = { ...orca, different_settings_to_system: 'outer_wall_speed;;', outer_wall_speed: '200,200,60,200' };
    expect(settings(mine, { name: 'x', limits: LEVELS.night })).toMatchObject({
      inherits: '0.20 Standard @Snapmaker U1 (0.4 nozzle)',
      outer_wall_speed: '140,140,140,140,60,60,140,140',
      travel_speed: '200,200,200,200,200,200,200,200',
      travel_speed_z: '15',
    });
    expect(settings(mine, { name: 'x' })['outer_wall_speed']).toBe('200,200,200,200,60,60,200,200');
  });

  it('takes the advice for the next slice along', () => {
    const advice = sliceAdvice({ config, nozzleDiameter: 0.4 }, { hardStartsByFeature: { infill: 9, 'solid-infill': 9 }, zReversals: 0 });
    const preset = settings(config, { name: 'x', advice });
    expect(preset).toMatchObject({ internal_solid_infill_pattern: 'concentric', infill_combination: '1' });
    expect(preset['travel_speed']).toBeUndefined();
  });

  it('is not made for a file that does not name its preset', () => {
    expect(slicerPreset({}, { name: 'x' })).toBeNull();
  });
});
