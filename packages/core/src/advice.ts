import type { GcodeMeta, MotionStats } from '@u1-hush/sim';

/**
 * A setting of the slicer that makes the same model start and stop less often, or lifts it off the
 * bed less often, for the next time it is sliced. Each one is here because
 * `tools/slice/try-settings.ts` measured it.
 */
export interface SliceAdvice {
  id: 'hops' | 'solid' | 'combined' | 'honeycomb';
  /** Which of the slicer's presets holds it. */
  preset: 'printer' | 'process';
  /** Page and group of the setting, in the slicer's own words. */
  where: string;
  setting: string;
  value: string;
  why: string;
  /** The same for a preset file, by the slicer's own names. */
  set: Record<string, string>;
}

/** Fewer bed moves than this and the owner would not notice the difference. */
const MANY_BED_MOVES = 100;

/** What to change in the slicer, going by the settings the file was sliced with. Nothing for a file that does not say. */
export function sliceAdvice({ config, nozzleDiameter }: Pick<GcodeMeta, 'config' | 'nozzleDiameter'>, { hardStartsByFeature: jolts, zReversals }: Pick<MotionStats, 'hardStartsByFeature' | 'zReversals'>): SliceAdvice[] {
  const advice: SliceAdvice[] = [];
  const lifts = config['z_hop']?.split(',').some((height) => Number(height) > 0);
  if (lifts && config['retract_lift_enforce']?.split(',').includes('All Surfaces') && zReversals >= MANY_BED_MOVES) {
    advice.push({
      id: 'hops',
      preset: 'printer',
      where: 'Printer settings, each Extruder',
      setting: 'Z-Hop, On surfaces',
      value: 'Top Only',
      why: `The bed goes down and up again ${Math.round(zReversals / 2).toLocaleString('en')} times in this print. With this it does so only over top surfaces, where a scratch would show. Try it on a small print first: a hop also keeps the nozzle clear of a corner that has curled up.`,
      set: { retract_lift_enforce: 'Top Only' },
    });
  }
  const solid = config['internal_solid_infill_pattern'];
  if (solid && solid !== 'concentric' && jolts['solid-infill']) {
    advice.push({
      id: 'solid',
      preset: 'process',
      where: 'Strength, Infill',
      setting: 'Internal solid infill pattern',
      value: 'Concentric',
      why: 'Lines that follow the outline turn less often than lines that go back and forth.',
      set: { internal_solid_infill_pattern: 'concentric' },
    });
  }
  // The slicer joins two layers only where the nozzle can lay a line that thick.
  const layer = Number(config['layer_height']);
  if (config['infill_combination'] === '0' && jolts.infill && nozzleDiameter !== null && layer > 0 && layer * 2 <= nozzleDiameter + 1e-6) {
    advice.push({
      id: 'combined',
      preset: 'process',
      where: 'Strength, Advanced',
      setting: 'Infill combination',
      value: 'On',
      why: 'Sparse infill is printed on every second layer, twice as thick. The walls stay as they are.',
      set: { infill_combination: '1' },
    });
  }
  if (config['sparse_infill_pattern'] === 'honeycomb' && jolts.infill) {
    advice.push({
      id: 'honeycomb',
      preset: 'process',
      where: 'Strength, Infill',
      setting: 'Sparse infill pattern',
      value: 'Adaptive Cubic',
      why: 'Of the patterns tried, Honeycomb had the most jolts: up to twice as many as Grid.',
      set: { sparse_infill_pattern: 'adaptivecubic' },
    });
  }
  return advice;
}
