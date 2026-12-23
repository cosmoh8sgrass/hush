import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { zipSync, type Zippable } from 'fflate';

/** Fixed, so that the same presets always make the same file. */
const DATED = new Date(2026, 11, 22);

/** One ZIP of presets per slicer and level, the way "Import Configs" takes them: JSON files, nothing else. */
export function presetZips(presets: string): Array<{ fileName: string; bytes: Uint8Array }> {
  return readdirSync(presets, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isDirectory() && entry.parentPath !== presets)
    .map(({ name: level, parentPath }) => {
      const files: Zippable = {};
      for (const file of readdirSync(join(parentPath, level)).sort()) files[file] = [new Uint8Array(readFileSync(join(parentPath, level, file))), { mtime: DATED }];
      return { fileName: `presets/hush-${level}-${basename(parentPath)}.zip`, bytes: zipSync(files, { level: 9 }) };
    });
}
