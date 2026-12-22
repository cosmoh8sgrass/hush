import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { indexGcode, simulate } from '@u1-hush/sim';
import { describe, expect, it } from 'vitest';
import { shapeOf } from './shape';

const read = (name: string): Uint8Array => new Uint8Array(readFileSync(fileURLToPath(new URL(`../../../../fixtures/corpus/${name}`, import.meta.url))));

interface Box {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}
const empty = (): Box => ({ minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity });
function grow(box: Box, x: number, y: number): void {
  box.minX = Math.min(box.minX, x);
  box.maxX = Math.max(box.maxX, x);
  box.minY = Math.min(box.minY, y);
  box.maxY = Math.max(box.maxY, y);
}

describe('shapeOf', () => {
  it.each(['box-1t-pla.gcode', 'quad-4t-pla.gcode', 'duo-2t-pla-petg.gcode'])('has the outer walls the simulator sees: %s', (name) => {
    const gcode = read(name);
    const index = indexGcode(gcode);
    const shape = shapeOf(gcode, index);
    expect(shape.starts).toHaveLength(index.layers.length + 1);
    expect(shape.tops[shape.tops.length - 1]).toBeCloseTo((index.layers[index.layers.length - 1] as { z: number }).z, 3);

    // The simulator reads the same file with code of its own.
    const walls = index.layers.map(empty);
    simulate(gcode, {
      index,
      onMove: ({ layer, feature, origin, from, delta }) => {
        if (layer < 0 || origin !== 'file' || !(delta[3] > 0) || (delta[0] === 0 && delta[1] === 0)) return;
        if (feature !== 'outer-wall' && feature !== 'top-surface' && feature !== 'bridge') return;
        const box = walls[layer] as Box;
        grow(box, from[0], from[1]);
        grow(box, from[0] + delta[0], from[1] + delta[1]);
      },
    });
    for (const layer of index.layers) {
      const box = empty();
      for (let i = shape.starts[layer.index] as number; i < (shape.starts[layer.index + 1] as number); i++) {
        grow(box, shape.lines[i * 4] as number, shape.lines[i * 4 + 1] as number);
        grow(box, shape.lines[i * 4 + 2] as number, shape.lines[i * 4 + 3] as number);
      }
      const wall = walls[layer.index] as Box;
      for (const side of ['minX', 'maxX', 'minY', 'maxY'] as const) expect(Math.abs(box[side] - wall[side]), `layer ${layer.index} ${side}`).toBeLessThan(0.5);
    }
  });

  it('knows which toolhead made what, in the colours of the file', () => {
    const gcode = read('quad-4t-pla.gcode');
    const shape = shapeOf(gcode, indexGcode(gcode));
    expect(shape.colours).toEqual(['#FFFFFF', '#161616', '#E63946', '#2A9D8F']);
    expect([...new Set(shape.tools)].sort()).toEqual([0, 1, 2, 3]);
  });
});
