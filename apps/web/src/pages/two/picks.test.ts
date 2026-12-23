import { expect, it } from 'vitest';
import { namesOf, withFiles, type Pick, type Picks } from './picks';

const pick = (name: string): Pick => ({ file: new File([], name) });
const [a, b, c] = [pick('a.gcode'), pick('b.gcode'), pick('c.gcode')];
const held = (picks: Picks): Array<string | undefined> => picks.map((one) => one?.file.name);

it('takes files the way they are dropped', () => {
  expect(held(withFiles([null, null], [a.file]))).toEqual(['a.gcode', undefined]);
  expect(held(withFiles([a, null], [b.file]))).toEqual(['a.gcode', 'b.gcode']);
  expect(held(withFiles([null, b], [a.file]))).toEqual(['a.gcode', 'b.gcode']);
  expect(held(withFiles([a, b], [c.file]))).toEqual(['a.gcode', 'c.gcode']);
  expect(held(withFiles([a, null], [b.file, c.file, a.file]))).toEqual(['b.gcode', 'c.gcode']);
});

it('gives two files of one name different names', () => {
  expect(namesOf([a, b], [null, null])).toEqual(['a.gcode', 'b.gcode']);
  expect(namesOf([a, pick('a.gcode')], [null, null])).toEqual(['a.gcode (first)', 'a.gcode (second)']);
  expect(namesOf([a, a], ['plate 1', 'plate 2'])).toEqual(['plate 1', 'plate 2']);
});
