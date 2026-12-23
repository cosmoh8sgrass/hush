import type { MotionStats } from '@u1-hush/sim';
import type { HushReport } from './types.js';

/** What a hard start or stop (`HARD_CHANGE` and `HARD_ACCEL` of the simulator) is called where people read it. */
export const JOLT_NOTE = 'A jolt is a start or stop that changes the head’s speed by more than 100 mm/s at more than 5,000 mm/s², the kind a table passes on. Softer ones remain.';

export interface JoltCount {
  before: number;
  after: number;
}

/** Jolts in the quiet layers, as sliced and with Hush. */
export function joltsOf({ layers }: Pick<HushReport, 'layers'>): JoltCount {
  const count = { before: 0, after: 0 };
  for (const layer of layers) {
    if (layer.level === 'normal') continue;
    count.before += layer.sliced.hardStarts;
    count.after += layer.hardStarts;
  }
  return count;
}

export type JoltSource = keyof MotionStats['hardStartsByFeature'];

/** As the slicer calls them. */
const SOURCES: Record<JoltSource, string> = {
  'outer-wall': 'Outer wall',
  'inner-wall': 'Inner wall',
  infill: 'Sparse infill',
  'solid-infill': 'Internal solid infill',
  'gap-infill': 'Gap infill',
  'top-surface': 'Top surface',
  'bottom-surface': 'Bottom surface',
  bridge: 'Bridges and overhangs',
  support: 'Support',
  'skirt-brim': 'Skirt and brim',
  'prime-tower': 'Prime tower',
  travel: 'Travel',
  'tool-change': 'Tool changes',
  other: 'Everything else',
};

/** What was being printed when the head jolted, the most first. */
export function joltSources(byFeature: MotionStats['hardStartsByFeature']): Array<{ id: JoltSource; name: string; count: number }> {
  return (Object.keys(byFeature) as JoltSource[]).map((id) => ({ id, name: SOURCES[id], count: byFeature[id] ?? 0 })).sort((a, b) => b.count - a.count);
}
