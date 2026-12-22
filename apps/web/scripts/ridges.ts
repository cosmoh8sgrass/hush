/**
 * Makes `src/scene/ridges.json`, the planned toolhead speeds of ten layers of the four-colour sample,
 * as sliced and at each level. The start page draws them as hills. `ridges.test.ts` fails when the
 * file is not what the engine makes today.
 *
 *   bun apps/web/scripts/make-ridges.ts
 */
import { hush } from '@u1-hush/core';
import { simulate, type SimOptions } from '@u1-hush/sim';
import type { RidgeData } from '../src/scene/ridges';

type Move = Parameters<NonNullable<SimOptions['onMove']>>[0];

/** Spread over the 40 layers, first layers and the thin top included. 0-based. */
const LAYERS = [2, 5, 9, 12, 16, 20, 23, 27, 31, 34];
const POINTS = 360;

function movesByLayer(gcode: Uint8Array): Move[][] {
  const layers: Move[][] = [];
  simulate(gcode, {
    onMove: (move) => {
      if (move.layer >= 0) (layers[move.layer] ??= []).push({ ...move, delta: [...move.delta] });
    },
  });
  return layers;
}

const endOf = (move: Move): number => move.startTime + move.accelT + move.cruiseT + move.decelT;

/**
 * Fastest speed in each of `POINTS` equal slices of the layer. The slices are taken from the print as
 * sliced for every level, move by move, so a hill keeps its place and only its height changes.
 */
function ridge(sliced: Move[], moves: Move[]): string {
  const start = sliced[0]!.startTime;
  const length = endOf(sliced[sliced.length - 1]!) - start;
  const top = new Uint8Array(POINTS);
  sliced.forEach((move, i) => {
    if (move.delta[0] === 0 && move.delta[1] === 0) return;
    const speed = Math.round(moves[i]!.cruiseV / 2);
    const from = Math.floor(((move.startTime - start) / length) * POINTS);
    const to = Math.min(POINTS - 1, Math.floor(((endOf(move) - start) / length) * POINTS));
    for (let k = from; k <= to; k++) top[k] = Math.max(top[k]!, speed);
  });
  return Buffer.from(top).toString('base64');
}

/** `oneColour` is only timed: without tool changes a print slows more, so its share is the careful one to quote. */
export function makeRidges(sliced: Uint8Array, oneColour: Uint8Array): RidgeData {
  const before = movesByLayer(sliced);
  const data: RidgeData = { layers: LAYERS, seconds: { normal: 0, evening: 0, night: 0, silent: 0 }, slowdown: { evening: 0, night: 0, silent: 0 }, halfSpeeds: { normal: [], evening: [], night: [], silent: [] } };
  data.halfSpeeds.normal = LAYERS.map((l) => ridge(before[l]!, before[l]!));
  for (const level of ['evening', 'night', 'silent'] as const) {
    const { output, report } = hush(sliced, { level });
    const after = movesByLayer(output);
    LAYERS.forEach((l) => {
      if (after[l]!.length !== before[l]!.length) throw new Error(`Layer ${l} has another number of moves at ${level}.`);
    });
    data.halfSpeeds[level] = LAYERS.map((l) => ridge(before[l]!, after[l]!));
    data.seconds.normal = Math.round(report.before.time);
    data.seconds[level] = Math.round(report.after.time);
    const box = hush(oneColour, { level }).report;
    data.slowdown[level] = Math.round((box.after.time / box.before.time - 1) * 1000) / 1000;
  }
  return data;
}
