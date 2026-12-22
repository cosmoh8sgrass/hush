import type { SlicerPreset } from '@u1-hush/core';
import { saveBlob } from '../../lib/download';

export const PRESET_NOTE = 'In Snapmaker Orca: File, Import, Import Configs. Then pick it under Process.';

export function savePreset(preset: SlicerPreset | null): void {
  if (preset) saveBlob(new Blob([preset.json], { type: 'application/json' }), `${preset.name}.json`);
}
