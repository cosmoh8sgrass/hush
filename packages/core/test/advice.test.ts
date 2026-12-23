import { describe, expect, it } from 'vitest';
import { sliceAdvice } from '../src/index.js';

const jolts = { hardStartsByFeature: { infill: 900, 'solid-infill': 400, travel: 70 }, zReversals: 1183 };
const sliced = (config: Record<string, string>, nozzleDiameter: number | null = 0.4) =>
  sliceAdvice({ config: { internal_solid_infill_pattern: 'monotonicline', infill_combination: '0', layer_height: '0.2', sparse_infill_pattern: 'grid', ...config }, nozzleDiameter }, jolts).map(({ id }) => id);

describe('what to change in the slicer', () => {
  it('names what is not set yet', () => {
    expect(sliced({})).toEqual(['solid', 'combined']);
    expect(sliced({ internal_solid_infill_pattern: 'concentric' })).toEqual(['combined']);
    expect(sliced({ internal_solid_infill_pattern: 'concentric', infill_combination: '1' })).toEqual([]);
    expect(sliced({ sparse_infill_pattern: 'honeycomb' })).toContain('honeycomb');
  });

  it('leaves out joined infill where two layers are thicker than the nozzle', () => {
    expect(sliced({ layer_height: '0.28' })).toEqual(['solid']);
    expect(sliced({ layer_height: '0.28' }, 0.6)).toEqual(['solid', 'combined']);
    expect(sliced({}, null)).toEqual(['solid']);
  });

  it('names the setting that leaves the bed still, unless the slicer hops nowhere or hardly ever', () => {
    const stock = { z_hop: '0.4,0.4', retract_lift_enforce: 'All Surfaces,All Surfaces' };
    expect(sliced(stock)).toEqual(['hops', 'solid', 'combined']);
    expect(sliced({ ...stock, retract_lift_enforce: 'Top Only,Top Only' })).not.toContain('hops');
    expect(sliced({ ...stock, z_hop: '0,0' })).not.toContain('hops');
    expect(sliceAdvice({ config: stock, nozzleDiameter: 0.4 }, { ...jolts, zReversals: 40 })).toEqual([]);
  });

  it('says nothing about features the print does not have, or settings the file does not state', () => {
    const none = { hardStartsByFeature: { travel: 70 }, zReversals: 0 };
    expect(sliceAdvice({ config: { internal_solid_infill_pattern: 'grid', infill_combination: '0', layer_height: '0.2' }, nozzleDiameter: 0.4 }, none)).toEqual([]);
    expect(sliceAdvice({ config: {}, nozzleDiameter: 0.4 }, jolts)).toEqual([]);
  });
});
