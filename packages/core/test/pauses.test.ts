/** Prints that stop for their owner: a real slice with a pause put in where Snapmaker Orca writes one, in front of a layer's first move. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { HushSession, pauseNote, previewPlan, unhush, type HushOptions, type PrintPause } from '../src/index.js';

const box = readFileSync(fileURLToPath(new URL('../../../fixtures/corpus/box-1t-pla.gcode', import.meta.url)), 'latin1');

/** Snapmaker Orca writes `;PAUSE_PRINT` and the printer profile's `machine_pause_gcode`, `M600` on a U1. */
function withPauses(...layers: number[]): Uint8Array {
  const parts = box.split(';LAYER_CHANGE\n');
  const text = parts.map((part, i) => (layers.includes(i) ? `;PAUSE_PRINT\nM600\n${part}` : part)).join(';LAYER_CHANGE\n');
  return new Uint8Array(Buffer.from(text, 'latin1'));
}

// Layers 41 and 101 as the printer counts them, in a print of 130.
const paused = withPauses(41, 101);
const session = new HushSession(paused);
const night: HushOptions = { level: 'night', startAt: Date.UTC(2026, 11, 23, 21, 36), utcOffsetMinutes: 0, marginMinutes: 0, quietHours: [{ start: '21:55', end: '07:00' }] };

describe('a print with pauses', () => {
  const { report, output } = session.run(night);

  it('is told where they are and which are in the quiet hours', () => {
    expect(report.pauses.map(({ layer, quiet }) => [layer, quiet])).toEqual([
      [40, false],
      [100, true],
    ]);
    for (const { layer, at } of report.pauses) expect(at).toBe(report.layers[layer]!.startTime);
    const warning = report.warnings.find(({ code }) => code === 'pauses')!.message;
    expect(warning).toMatch(/^This print pauses at layer 101, about 2[12]:\d\d on Wednesday, in your quiet hours, and stands still until someone presses Resume\./);
    expect(warning).toContain('The quiet hours after it are placed as if that happens at once.');
  });

  it('is previewed with the same ones', () => {
    const times = { ...session.slicedTimes(), quiet: { night: session.quietTimes('night', { protectSurface: true }) } };
    const preview = previewPlan(times, { ...night, startAt: night.startAt!, utcOffsetMinutes: 0, marginMinutes: 0 })!;
    expect(preview.pauses.map(({ layer, quiet }) => [layer, quiet])).toEqual(report.pauses.map(({ layer, quiet }) => [layer, quiet]));
    preview.pauses.forEach(({ at }, i) => expect(Math.abs(at - report.pauses[i]!.at)).toBeLessThan(5));
  });

  it('keeps them, and gives the slice back when undone', () => {
    expect(Buffer.from(output).toString('latin1').match(/^M600$/gm)).toHaveLength(2);
    expect(Buffer.compare(unhush(output), paused)).toBe(0);
  });
});

describe('the words for them', () => {
  const clock = (seconds: number): string => `${seconds}`;
  const pause = (layer: number, quiet: boolean): PrintPause => ({ layer, at: layer * 10, quiet });

  it('name the ones at night first, and count what is too many to name', () => {
    expect(pauseNote([], clock, true)).toBeNull();
    expect(pauseNote([pause(4, false), pause(9, false)], clock, false)).toBe('This print pauses at layer 5, about 40 and at layer 10, about 90 and stands still until someone presses Resume.');
    expect(pauseNote([pause(1, false), ...[2, 3, 4, 5, 6].map((layer) => pause(layer, true))], clock, true)).toBe(
      'This print pauses at layer 3, about 20, at layer 4, about 30, at layer 5, about 40 and 2 more times, all in your quiet hours, and stands still until someone presses Resume. The quiet hours after it are placed as if that happens at once.',
    );
  });
});
