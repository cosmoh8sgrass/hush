import { describe, expect, it } from 'vitest';
import { LEVELS } from '../src/levels.js';
import { isHushed } from '../src/marker.js';
import { rewrite } from '../src/rewrite.js';
import { unhush } from '../src/unhush.js';
import type { LayerLevel } from '../src/types.js';
import { COVER_LINE, START_BLOCK, bytes, fixture, layer, only, richFile, text } from './fixtures.js';
import type { FixtureOptions } from './fixtures.js';

const shapes: Array<[string, FixtureOptions]> = [
  ['LF', {}],
  ['CRLF', { eol: '\r\n' }],
  ['LF without a final line ending', { finalNewline: false }],
  ['CRLF without a final line ending', { eol: '\r\n', finalNewline: false }],
  ['a last layer that runs to the end of the file', { lastLayerToEnd: true }],
  ['no final line ending and a last layer that runs to the end', { finalNewline: false, lastLayerToEnd: true }],
  ['a top cover', { start: [...START_BLOCK, COVER_LINE] }],
];

const policies = [LEVELS.evening, LEVELS.night, LEVELS.silent, only({ partFanMax: 0.3, auxFanMax: 0, travelSpeed: 50, printSpeed: 30, accel: 500 }), only({ travelSpeed: 200, printSpeed: 140, accel: 3000, avoidSpeeds: [{ from: 60, to: 180 }] })];

const plans: Array<[string, (i: number) => boolean]> = [
  ['every layer', () => true],
  ['the first half', (i) => i < 2],
  ['the second half', (i) => i >= 2],
  ['every other layer', (i) => i % 2 === 1],
];

describe('unhush', () => {
  for (const [shape, options] of shapes) {
    for (const [planName, pick] of plans) {
      it(`restores ${shape}, quiet in ${planName}, byte for byte at every level`, () => {
        const file = richFile(options);
        for (const policy of policies) {
          for (const protectSurface of [true, false]) {
            const levels: LayerLevel[] = file.index.layers.map((_, i) => (pick(i) ? policy : null));
            const { output, edits } = rewrite(file.bytes, file.index, levels, { protectSurface, headerNotes: ['mode=test'] });
            expect(edits.linesChanged).toBeGreaterThan(0);
            expect(isHushed(output)).toBe(true);
            expect(text(unhush(output))).toBe(file.text);
          }
        }
      });
    }
  }

  it('returns a file without Hush marks unchanged, as the same object', () => {
    const file = richFile();
    expect(unhush(file.bytes)).toBe(file.bytes);
    expect(isHushed(file.bytes)).toBe(false);
  });

  it('leaves a comment alone that merely mentions hush', () => {
    const file = fixture([layer(0.2, ['G1 X60 Y60 F30000 ; hush now', '; hush little baby', 'G1 X70 Y60 ; hush F=maybe not'])]);
    expect(unhush(file.bytes)).toBe(file.bytes);
    const { output } = rewrite(file.bytes, file.index, [LEVELS.night]);
    expect(text(output)).toContain('G1 X60 Y60 F12000 ; hush now ; hush F=30000');
    expect(text(unhush(output))).toBe(file.text);
  });

  it('refuses to guess when a marked line was edited afterwards', () => {
    const file = fixture([layer(0.2, ['G1 X60 Y60 F30000'])]);
    const output = text(rewrite(file.bytes, file.index, [LEVELS.night]).output);
    const tampered = output.replace('G1 X60 Y60 F12000 ; hush F=30000', 'G1 X60 Y60 ; hush F=30000');
    expect(tampered).not.toBe(output);
    expect(() => unhush(bytes(tampered))).toThrow(/no longer matches/);
  });

  it('still restores a file whose header block another tool stripped, and rewrite refuses to mark it twice', () => {
    const file = richFile();
    const output = text(rewrite(file.bytes, file.index, file.index.layers.map(() => LEVELS.night)).output);
    const stripped = bytes(output.split('\n').filter((l) => !l.startsWith('; hush:')).join('\n'));
    expect(isHushed(stripped)).toBe(true);
    expect(() => rewrite(stripped, file.index, [LEVELS.night])).toThrow(/already carries Hush marks/);
    expect(text(unhush(stripped))).toBe(file.text);
  });

  it('keeps bytes outside ASCII intact', () => {
    const start = ['; HEADER_BLOCK_START', '; model: caf\xe9 \xff\x80 holder', '; HEADER_BLOCK_END', 'M83', 'G28'];
    const file = fixture([layer(0.2, ['G1 X60 Y60 F30000 ; d\xe9placement'])], { start });
    const { output } = rewrite(file.bytes, file.index, [LEVELS.night]);
    expect(text(output)).toContain('G1 X60 Y60 F12000 ; d\xe9placement ; hush F=30000');
    expect(Array.from(unhush(output))).toEqual(Array.from(file.bytes));
  });
});
