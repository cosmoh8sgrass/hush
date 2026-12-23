/** What a start means for a print with four colours. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { HushSession, previewPlan, startOf, type HushOptions } from '../src/index.js';

const quad = readFileSync(fileURLToPath(new URL('../../../fixtures/corpus/quad-4t-pla.gcode', import.meta.url)));
/** The tool changes of each layer, counted in the text. Before the first layer the start routine picks its own. */
const changes = quad.toString('latin1').split(';LAYER_CHANGE\n').slice(1).map((layer) => (layer.match(/^T\d/gm) ?? []).length);

describe('the tool changes of a start', () => {
  const session = new HushSession(new Uint8Array(quad));
  const times = { ...session.slicedTimes(), quiet: { night: session.quietTimes('night', { protectSurface: true }) } };
  const clock = { quietHours: [{ start: '22:00', end: '07:00' }], utcOffsetMinutes: 0, marginMinutes: 0 };
  const started = (hour: number, minute: number) => {
    const options: HushOptions & { startAt: number } = { level: 'night', startAt: Date.UTC(2026, 11, 23, hour, minute), protectSurface: true, ...clock };
    return { options, start: startOf(previewPlan(times, { ...options, ...clock })!, times.lead, options.startAt, clock) };
  };

  it('are counted where they fall into the quiet hours', () => {
    const { options, start } = started(21, 15);
    const { report } = session.run(options);
    const quiet = changes.filter((_, i) => report.layers[i]!.level !== 'normal').reduce((sum, count) => sum + count, 0);
    const all = changes.reduce((sum, count) => sum + count, 0);
    expect(quiet).toBeGreaterThan(20);
    expect(quiet).toBeLessThan(all - 20);
    expect(report.toolChanges).toEqual({ all, quiet });
    expect(start.nightToolChanges).toBe(quiet);
  });

  it('are none in a print that is done before', () => {
    expect(started(12, 0).start.nightToolChanges).toBe(0);
  });
});
