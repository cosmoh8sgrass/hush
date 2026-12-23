import { readFileSync } from 'node:fs';
import { simulate } from '@u1-hush/sim';
import { describe, expect, it } from 'vitest';
import { hush } from '../src/hush.js';
import { LEVELS } from '../src/levels.js';
import { rewrite } from '../src/rewrite.js';
import { unhush } from '../src/unhush.js';
import { LONGEST_WAIT, waitOf, withWait } from '../src/wait.js';
import { bytes, richFile, text } from './fixtures.js';
import type { FixtureOptions } from './fixtures.js';

const shapes: Array<[string, FixtureOptions]> = [
  ['LF', {}],
  ['CRLF', { eol: '\r\n' }],
  ['no final line ending', { finalNewline: false }],
];

/** Seconds of the dwells Hush added, and what the longest one takes. */
function dwells(file: string): { total: number; longest: number } {
  const each = [...file.matchAll(/^G4 P(\d+) ; hush\+\r?$/gm)].map(([, ms]) => Number(ms) / 1000);
  return { total: each.reduce((sum, s) => sum + s, 0), longest: Math.max(...each) };
}

describe('withWait', () => {
  for (const [shape, options] of shapes) {
    it(`goes in front of the first command and comes out again byte for byte: ${shape}`, () => {
      const file = richFile(options);
      const quiet = rewrite(file.bytes, file.index, file.index.layers.map(() => LEVELS.night)).output;
      for (const source of [file.bytes, quiet]) {
        const waiting = withWait(source, 8 * 3600 + 17, 3000);
        const out = text(waiting);
        expect(dwells(out)).toEqual({ total: 8 * 3600 + 17, longest: 5 });
        const commands = out.split(/\r?\n/).filter((line) => line.trim() !== '' && !line.startsWith(';'));
        expect(commands.slice(0, 4)).toEqual(['TURN_OFF_HEATERS ; hush+', 'SET_DISPLAY_TEXT MSG="Hush: the print begins in 8 h" ; hush+', 'M73 P0 R530 ; hush+', 'G4 P5000 ; hush+']);
        const last = commands.lastIndexOf('SET_DISPLAY_TEXT ; hush+');
        expect(commands[last - 1]).toBe('G4 P2000 ; hush+');
        // From there on it is the file it was.
        const rest = text(source).split(/\r?\n/).filter((line) => line.trim() !== '' && !line.startsWith(';'));
        expect(commands.slice(last + 1)).toEqual(rest);
        expect(text(unhush(waiting))).toBe(file.text);
        expect(waitOf(waiting)).toBe(8 * 3600 + 17);
        expect(waitOf(source)).toBeNull();
      }
    });
  }

  it('leaves a real print as it was, and says how long both take where the printer reads the time', () => {
    const sliced = readFileSync(new URL('../../../fixtures/corpus/box-1t-pla.gcode', import.meta.url));
    const { output, report } = hush(sliced, { level: 'night', startAt: 0, utcOffsetMinutes: 0 });
    for (const [source, seconds] of [[output, report.after.time], [sliced, report.before.time]] as const) {
      const waiting = withWait(source, 3600, seconds);
      expect(dwells(text(waiting)).total).toBe(3600);
      // The simulator takes everything in front of the first layer as one estimate, so to it the print is the same.
      expect(simulate(waiting).total.time).toBe(simulate(source).total.time);
      const said = /^; estimated printing time \(normal mode\) = 1h (\d+)m (\d+)s$/m.exec(text(waiting)) as RegExpExecArray;
      expect(Number(said[1]) * 60 + Number(said[2])).toBe(Math.floor(seconds));
      expect(Buffer.compare(unhush(waiting), sliced)).toBe(0);
    }
  });

  it('refuses a wait that is none, too long, or a second one', () => {
    const file = richFile();
    for (const seconds of [0, -5, NaN, LONGEST_WAIT + 1]) expect(() => withWait(file.bytes, seconds, 60)).toThrow(RangeError);
    expect(() => withWait(withWait(file.bytes, 60, 60), 60, 60)).toThrow('waits already');
    expect(waitOf(bytes(''))).toBeNull();
  });
});
