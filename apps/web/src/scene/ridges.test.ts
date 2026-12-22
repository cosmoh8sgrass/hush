import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { makeRidges } from '../../scripts/ridges';
import stored from './ridges.json';
import { outline } from './ridges';

const sample = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`../../../../fixtures/corpus/${name}.gcode`, import.meta.url)));

describe('the hills on the start page', () => {
  it('are what the engine plans for the samples today', () => {
    expect(stored).toEqual(makeRidges(sample('quad-4t-pla'), sample('box-1t-pla')));
  });

  it('are nowhere higher than the fastest planned speed of their layer', () => {
    for (const encoded of [...stored.halfSpeeds.normal, ...stored.halfSpeeds.night]) {
      const top = Math.max(...Buffer.from(encoded, 'base64')) * 2;
      expect(Math.max(...outline(encoded))).toBeLessThanOrEqual(top + 1e-3);
    }
  });
});
