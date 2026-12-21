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

/** The moves of layer `layer` (0-based) of a print, planned in the context of the whole file. */
export function traceLayer(source: Uint8Array, layer: number, options: Pick<SimOptions, 'machine' | 'index'> = {}): MotionTrace {
  const flat: number[] = [];
  let origin = NaN;
  const sim = simulate(source, {
    ...options,
    onMove: (move) => {
      if (move.layer !== layer) return;
      if (origin !== origin) origin = move.startTime;
      const [dx, dy, dz, de] = move.delta;
      const still = dx === 0 && dy === 0 && dz === 0;
      const kind = still
        ? TRACE_KIND.filament
        : move.origin !== 'file'
          ? TRACE_KIND.firmware
          : de > 0 && (dx !== 0 || dy !== 0)
            ? TRACE_KIND.extrude
            : TRACE_KIND.travel;
      flat.push(
        move.startTime - origin, move.from[0], move.from[1], move.from[2], dx, dy, dz,
        move.startV, move.cruiseV, move.endV, move.accelT, move.cruiseT, move.decelT, kind,
      );
    },
  });
  const result = sim.layers[layer];
  if (!result) throw new RangeError(`This print has no layer ${layer + 1}.`);
  return { moves: Float32Array.from(flat), duration: result.stats.time };
}

