import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The slicer presets in `presets`, keyed by slicer, level and file name
 * ("orcaslicer/night/Hush Night ….json").
 *
 * Like web-assets.ts, this is the source-checkout version. The release build swaps it for a
 * module with the same export that carries the files.
 */
export function loadPresetFiles(): Map<string, string> {
  const root = fileURLToPath(new URL('../../../presets/', import.meta.url));
  const files = new Map<string, string>();
  for (const slicer of ['snapmaker-orca', 'orcaslicer']) {
    for (const level of readdirSync(join(root, slicer))) {
      for (const name of readdirSync(join(root, slicer, level))) files.set(`${slicer}/${level}/${name}`, readFileSync(join(root, slicer, level, name), 'utf8'));
    }
  }
  return files;
}
