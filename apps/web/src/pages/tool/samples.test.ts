/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openPrintFile } from '@u1-hush/core';
import { indexGcode } from '@u1-hush/sim';
import { describe, expect, it } from 'vitest';
import { LEVELS_PRINT, SAMPLE_PRINTS, SLICED_TWICE } from './samples';

const read = (relative: string): Uint8Array => new Uint8Array(readFileSync(fileURLToPath(new URL(relative, import.meta.url))));

describe('sample prints', () => {
  it.each([...SAMPLE_PRINTS, SLICED_TWICE[1], LEVELS_PRINT])('$fileName is the committed slice, and its label states its layers, tool changes and filament', (sample) => {
    const bundled = read(`../../../public/samples/${sample.fileName}`);
    expect(bundled).toEqual(read(`../../../../../fixtures/${sample === LEVELS_PRINT ? 'levels' : sample === SLICED_TWICE[1] ? 'settings' : 'corpus'}/${sample.fileName}`));

    const plates = openPrintFile(bundled, sample.fileName).plates;
    expect(plates).toHaveLength(1);
    const index = indexGcode(plates[0]?.gcode ?? new Uint8Array());
    expect(index.meta.printerModel).toBe('Snapmaker U1');
    expect(index.layers).toHaveLength(sample.layers);
    expect(index.toolChanges).toHaveLength(sample.toolChanges);
    const text = new TextDecoder().decode(plates[0]?.gcode);
    expect(Math.round(Number(/^; total filament used \[g\] = ([\d.]+)/m.exec(text)?.[1]))).toBe(sample.grams);
  });
});
