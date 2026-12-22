import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { zipSync, type Zippable } from 'fflate';

/** Fixed, so that the same presets always make the same file. */
const DATED = new Date(2026, 11, 22);

/** One ZIP of presets per level, the way Snapmaker Orca's "Import Configs" takes them: JSON files, nothing else. */
export function presetZips(folder: string): Array<{ fileName: string; bytes: Uint8Array }> {
  return readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name: level }) => {
      const files: Zippable = {};
      for (const file of readdirSync(join(folder, level)).sort()) files[file] = [new Uint8Array(readFileSync(join(folder, level, file))), { mtime: DATED }];
      return { fileName: `presets/hush-${level}-snapmaker-orca.zip`, bytes: zipSync(files, { level: 9 }) };
    });
}
