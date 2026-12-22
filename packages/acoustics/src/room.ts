/** Is the print loud enough here to be measured? Asked while it runs, when the phone can still be put closer. */
import { percentileLevel } from './levels.js';
import type { LevelTrace } from './types.js';

/** The quietest of the last minute before the print, which may already have fans and the first movements in it. */
const ROOM_SECONDS = 60;
/** The printer makes its first moves this long before the first layer. */
const PURGE_SECONDS = 15;
const MIN_ROOM_SECONDS = 5;

/**
 * How far the sound of the print stands above the room before it, dB: its usual level since `printsFrom`
 * (seconds of the trace) against the quiet moments of the minute before. Null when too little was heard of either.
 */
export function aboveRoom(trace: LevelTrace, printsFrom: number): number | null {
  const { levels, frameSeconds } = trace;
  const between = (from: number, to: number): number[] => Array.from(levels.subarray(Math.max(0, Math.round(from / frameSeconds)), Math.max(0, Math.round(to / frameSeconds)))).filter((v) => v === v);
  const room = between(printsFrom - PURGE_SECONDS - ROOM_SECONDS, printsFrom - PURGE_SECONDS);
  const print = between(printsFrom, levels.length * frameSeconds);
  if (Math.min(room.length, print.length) * frameSeconds < MIN_ROOM_SECONDS) return null;
  return percentileLevel(print, 50) - percentileLevel(room, 90);
}
