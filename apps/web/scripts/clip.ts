/**
 * Makes `public/samples/clip.bin`, the few seconds of the four-colour sample that the start page
 * plays as sliced and at Night. `clip.test.ts` fails when the file is not what the engine makes today.
 *
 *   bun apps/web/scripts/make-clip.ts
 */
import { hush } from '@u1-hush/core';
import { TRACE_STRIDE, traceLayer } from '@u1-hush/sim';
import { encodeClip } from '../src/player/clip';
import { clip } from '../src/player/motion';

/** Layer 21 of 40 (0-based 20). Its first 16 s hold walls, infill, the prime tower and one tool change. */
const LAYER = 20;
const SECONDS = 16;

export function makeClip(sliced: Uint8Array): Uint8Array<ArrayBuffer> {
  const quiet = hush(sliced, { level: 'night' }).output;
  const before = traceLayer(sliced, LAYER);
  const after = traceLayer(quiet, LAYER);
  let count = 0;
  while ((before.moves[count * TRACE_STRIDE] as number) < SECONDS) count++;
  return encodeClip({ before: clip(before, count), after: clip(after, count) });
}
