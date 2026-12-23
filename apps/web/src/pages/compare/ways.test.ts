import { readFileSync } from 'node:fs';
import { hush } from '@u1-hush/core';
import { indexGcode, simulate } from '@u1-hush/sim';
import { expect, test } from 'vitest';
import ways from './ways.json';

const file = readFileSync(new URL('../../../../../fixtures/corpus/box-1t-pla.gcode', import.meta.url));
const planned = (gcode: Uint8Array): { time: number; jolts: number } => {
  const { total } = simulate(gcode);
  return { time: Math.round(total.time), jolts: total.hardStarts };
};

test('the comparison was made with the planner and the levels as they are now', () => {
  const { stock, slider, file: quiet } = ways.one;
  expect(planned(file)).toEqual({ time: stock.time, jolts: stock.jolts });
  expect(planned(hush(file, { level: 'night' }).output)).toEqual({ time: quiet.night.time, jolts: quiet.night.jolts });
  const { byteStart } = indexGcode(file).layers[0]!;
  const half = Buffer.concat([file.subarray(0, byteStart), Buffer.from('M220 S50\n'), file.subarray(byteStart)]);
  expect(planned(half)).toEqual({ time: slider[50].time, jolts: slider[50].jolts });
});
