import { describe, expect, it } from 'vitest';
import { hush } from '../src/hush.js';
import { LEVELS } from '../src/levels.js';
import { lineEdits } from '../src/lines.js';
import { rewrite } from '../src/rewrite.js';
import { bytes, fixture, layer, lines, richFile } from './fixtures.js';

describe('the lines Hush changed', () => {
  it('give the sliced file back when each is put in its place', () => {
    for (const eol of ['\n', '\r\n'] as const) {
      const file = richFile({ eol });
      const { output } = hush(file.bytes, { level: 'night', lightOff: true });
      const quiet = lines(output);
      const edits = lineEdits(output, 0, output.length, 1);
      const at = new Map(edits.map((edit) => [edit.line, edit]));
      const back = quiet.flatMap((text, i) => {
        if (text.startsWith('; hush:')) return [];
        const edit = at.get(i + 1);
        if (!edit) return [text];
        expect(text.startsWith(edit.quiet)).toBe(true);
        return edit.sliced === null ? [] : [edit.sliced];
      });
      expect(back).toEqual(lines(file.bytes));
    }
  });

  it('say which speed the sliced file runs a move at, also where its line does not', () => {
    const file = fixture([layer(0.2, [';TYPE:Inner wall', 'G1 X60 Y60 F30000', 'G1 X100 Y60 E1.5', 'G1 F9000 ; hush, says its owner'])]);
    const { output } = rewrite(file.bytes, file.index, [LEVELS.night]);
    const moves = lineEdits(output, 0, output.length, 1).filter((edit) => edit.quiet.startsWith('G1'));
    expect(moves.map(({ sliced, quiet, slicedFeed }) => [sliced, quiet, slicedFeed])).toEqual([
      ['G1 X60 Y60 F30000', 'G1 X60 Y60 F12000', 30000],
      ['G1 X100 Y60 E1.5', 'G1 X100 Y60 E1.5 F8400', 30000],
    ]);
  });

  it('are none in a file Hush has not made', () => {
    expect(lineEdits(bytes('G1 X1 F600\nG1 X2 ; hush now\n'), 0, 29, 1)).toEqual([]);
  });
});
