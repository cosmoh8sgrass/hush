import { fileURLToPath } from 'node:url';
import { LEVELS } from '@u1-hush/core';
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { QUIET_LEVELS } from '../src/lib/levels';
import { presetZips } from './presets';

const zips = presetZips(fileURLToPath(new URL('../../../presets', import.meta.url)));

describe.each([
  ['snapmaker-orca', 18, /^0\.\d\dmm .* @Snapmaker U1 \(0\.\d nozzle\)$/],
  ['orcaslicer', 37, /^0\.\d\d .* @Snapmaker U1 \(0\.\d(\+0\.6)? nozzle\)$/],
])('presets for %s', (slicer, count, parent) => {
  it.each(QUIET_LEVELS)('%s: a twin of every U1 preset, held to the level as it is today', (id) => {
    const level = LEVELS[id];
    const files = Object.entries(unzipSync(zips.find((zip) => zip.fileName === `presets/hush-${id}-${slicer}.zip`)!.bytes));
    expect(files).toHaveLength(count);
    for (const [file, bytes] of files) {
      const preset = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, string | string[]>;
      // What the slicer's importer needs: a parent it knows, a version, and the key that says "process".
      expect(preset).toMatchObject({ name: file.replace('.json', ''), print_settings_id: preset.name, inherits: expect.stringMatching(parent), version: expect.stringMatching(/^\d+\.\d+\.\d+\.\d+$/) });
      expect(preset.travel_speed).toBe(String(level.travelSpeed));
      expect(preset.travel_acceleration).toBe(String(level.accel));
      expect(preset.travel_speed_z).toBe(String(level.zVelocity));
      for (const [key, value] of Object.entries(preset)) {
        const cap = key.endsWith('_acceleration') ? level.accel : /(?<!travel)_speed$/.test(key) ? level.printSpeed : null;
        if (cap !== null) for (const one of [value].flat()) if (!one.endsWith('%')) expect(Number(one), `${file}: ${key}`).toBeLessThanOrEqual(cap);
      }
    }
  });
});
