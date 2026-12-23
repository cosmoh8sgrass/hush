import { TRACE_STRIDE, type MotionTrace } from '@u1-hush/sim';

/** The same stretch of a print twice: as sliced and as Hush rewrote it. Move for move the same path. */
export interface TracePair {
  before: MotionTrace;
  after: MotionTrace;
}

export type Side = keyof TracePair;
export const SIDES: readonly Side[] = ['before', 'after'];

/** Little-endian 32-bit floats: moves per trace, both durations, then the moves of each trace. */
export function encodeClip(pair: TracePair): Uint8Array<ArrayBuffer> {
  const count = pair.before.moves.length / TRACE_STRIDE;
  const out = new DataView(new ArrayBuffer(4 * (3 + pair.before.moves.length + pair.after.moves.length)));
  [count, pair.before.duration, pair.after.duration, ...pair.before.moves, ...pair.after.moves].forEach((v, i) => out.setFloat32(4 * i, v, true));
  return new Uint8Array(out.buffer);
}

export function decodeClip(buffer: ArrayBuffer): TracePair {
  const view = new DataView(buffer);
  const values = Float32Array.from({ length: buffer.byteLength >> 2 }, (_, i) => view.getFloat32(4 * i, true));
  const size = (values[0] ?? 0) * TRACE_STRIDE;
  if (values.length !== 3 + 2 * size) throw new Error('The clip is damaged.');
  return {
    before: { duration: values[1] as number, moves: values.slice(3, 3 + size) },
    after: { duration: values[2] as number, moves: values.slice(3 + size) },
  };
}
