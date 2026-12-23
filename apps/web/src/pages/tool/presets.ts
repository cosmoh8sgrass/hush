import type { SlicerPreset } from '@u1-hush/core';
import { saveBlob } from '../../lib/download';

export const PRESET_NOTE = 'In the slicer: File, Import, Import Configs. Then pick it under Process.';

export function savePreset(preset: SlicerPreset | null): void {
  if (preset) saveBlob(new Blob([preset.json], { type: 'application/json' }), `${preset.name}.json`);
}
