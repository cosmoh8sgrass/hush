import { simulate } from './simulate.js';
import type { SimOptions } from './types.js';

/** Numbers per move in `MotionTrace.moves`, in this order. Times are seconds from the start of the trace. */
export const TRACE_FIELDS = [
  'start', 'x', 'y', 'z', 'dx', 'dy', 'dz', 'startV', 'cruiseV', 'endV', 'accelT', 'cruiseT', 'decelT', 'kind',
] as const;

export const TRACE_STRIDE = TRACE_FIELDS.length;

/** `kind` of a move: how a drawing should treat it. */
export const TRACE_KIND = {
  travel: 0,
  /** Lays down plastic while moving. */
  extrude: 1,
  /** Made by the firmware's own tool-change, purge or park routine. */
  firmware: 2,
  /** Filament only: the head stands still. */
  filament: 3,
} as const;

/** The planned moves of one layer, flat, so they can cross to another thread without copying. */
export interface MotionTrace {
  moves: Float32Array;
  /** Seconds from the start of the layer to the start of the next one, waits included. */
  duration: number;
}

/**
 * The moves of layers `first` to `last` (0-based, `last` included) of a print, one trace per layer,
 * planned in the context of the whole file. It is one simulation however many layers are asked for.
 */
export function traceLayers(source: Uint8Array, first: number, last: number, options: Pick<SimOptions, 'machine' | 'index'> = {}): MotionTrace[] {
  let flat = new Float32Array(TRACE_STRIDE * 4096);
  let used = 0;
  let current = -1;
  let origin = 0;
  const startOf: number[] = [];
  const sim = simulate(source, {
    ...options,
    onMove: (move) => {
      const { layer } = move;
      if (layer < first || layer > last) return;
      if (layer !== current) {
        current = layer;
        origin = move.startTime;
        startOf[layer - first] = used;
      }
      if (used + TRACE_STRIDE > flat.length) {
        const more = new Float32Array(flat.length * 2);
        more.set(flat);
        flat = more;
      }
      const { from, delta } = move;
      const dx = delta[0];
      const dy = delta[1];
      const dz = delta[2];
      flat[used] = move.startTime - origin;
      flat[used + 1] = from[0];
      flat[used + 2] = from[1];
      flat[used + 3] = from[2];
      flat[used + 4] = dx;
      flat[used + 5] = dy;
      flat[used + 6] = dz;
      flat[used + 7] = move.startV;
      flat[used + 8] = move.cruiseV;
      flat[used + 9] = move.endV;
      flat[used + 10] = move.accelT;
      flat[used + 11] = move.cruiseT;
      flat[used + 12] = move.decelT;
      flat[used + 13] =
        dx === 0 && dy === 0 && dz === 0
          ? TRACE_KIND.filament
          : move.origin !== 'file'
            ? TRACE_KIND.firmware
            : delta[3] > 0 && (dx !== 0 || dy !== 0)
              ? TRACE_KIND.extrude
              : TRACE_KIND.travel;
      used += TRACE_STRIDE;
    },
  });
  if (!sim.layers[first] || !sim.layers[last]) throw new RangeError(`This print has no layer ${(sim.layers[first] ? last : first) + 1}.`);
  const out: MotionTrace[] = [];
  let end = used;
  for (let layer = last; layer >= first; layer--) {
    const start = startOf[layer - first] ?? end;
    out.unshift({ moves: flat.subarray(start, end), duration: (sim.layers[layer] as (typeof sim.layers)[number]).stats.time });
    end = start;
  }
  return out;
}

/** The moves of layer `layer` (0-based) of a print, planned in the context of the whole file. */
export function traceLayer(source: Uint8Array, layer: number, options: Pick<SimOptions, 'machine' | 'index'> = {}): MotionTrace {
  const { moves, duration } = traceLayers(source, layer, layer, options)[0] as MotionTrace;
  return { moves: moves.slice(), duration };
}
