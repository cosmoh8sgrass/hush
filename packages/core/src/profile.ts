import { simulate } from '@u1-hush/sim';
import type { GcodeIndex, MotionStats, PlannedMove, Simulation } from '@u1-hush/sim';
import { breaksOff } from './complete.js';
import { LEVELS } from './levels.js';
import { waitOf } from './wait.js';

/** Faster than this, Night holds a travel back: mm/s. */
export const FAST_SPEED = LEVELS.night.travelSpeed as number;

/**
 * How fast and how hard a print file drives the U1, from every move of its layers and its end.
 * The start routine is in the time only: its moves are the firmware's own and cannot be read from
 * the file. These are facts about planned motion, and say nothing about decibels.
 */
export interface Profile {
  /** Seconds, start routine and waits included. */
  time: number;
  printTime: number;
  travelTime: number;
  toolChangeTime: number;
  waitTime: number;
  layers: number;
  /** Top of the highest layer, and the thickest layer but the first, mm. */
  height: number;
  layerHeight: number;
  toolChanges: number;
  isU1: boolean;
  /** False for a file that breaks off before the end of its print. */
  complete: boolean;
  /** Seconds Hush makes the print stand still before it begins, not in `time`. Null when it does not. */
  wait: number | null;
  /** Grams as stated by the slicer, or null for a file that does not say. */
  filament: number | null;
  /** Highest speeds reached, mm/s: while printing, on travel moves, and in the firmware's own routines (0 when it has none). */
  topPrint: number;
  topTravel: number;
  topFirmware: number;
  /** Highest accelerations used, mm/s²: on moves of the file, in the firmware's own routines, and of the bed. */
  topAccel: number;
  topFirmwareAccel: number;
  topZAccel: number;
  /** Jolts: hard starts and stops, as everywhere in Hush. */
  hardStarts: number;
  /** The same, by what was being printed. */
  joltsBy: MotionStats['hardStartsByFeature'];
  /** How often the bed drops away from the nozzle and comes back. */
  bedHops: number;
  /** Seconds in motion above `FAST_SPEED`. */
  fastTime: number;
  /** Seconds in motion above each of the speeds asked for. */
  above: Array<{ speed: number; seconds: number }>;
  /** Average duty of the fans over the print, 0 to 1. */
  partFan: number;
  auxFan: number;
}

/** Seconds of one ramp between two speeds that lie above `speed`. */
function rampAbove(from: number, to: number, seconds: number, speed: number): number {
  const top = Math.max(from, to);
  const low = Math.min(from, to);
  if (top <= speed) return 0;
  return low >= speed ? seconds : (seconds * (top - speed)) / (top - low);
}

export function secondsAbove(move: Pick<PlannedMove, 'startV' | 'cruiseV' | 'endV' | 'accelT' | 'cruiseT' | 'decelT'>, speed: number): number {
  return (
    rampAbove(move.startV, move.cruiseV, move.accelT, speed) + (move.cruiseV > speed ? move.cruiseT : 0) + rampAbove(move.cruiseV, move.endV, move.decelT, speed)
  );
}

interface ProfileOptions {
  /** An index already built for exactly these bytes. */
  index?: GcodeIndex;
  onProgress?: (fraction: number) => void;
}

export function profileOf(gcode: Uint8Array, speeds: readonly number[], options: ProfileOptions = {}): Profile {
  const above = speeds.map((speed) => ({ speed, seconds: 0 }));
  let fastTime = 0;
  let topPrint = 0;
  let topTravel = 0;
  let topFirmware = 0;
  let topAccel = 0;
  let topFirmwareAccel = 0;
  let topZAccel = 0;
  let bedHops = 0;
  let lifted = false;
  const onMove = (move: PlannedMove): void => {
    const [x, y, z] = move.delta;
    const ramps = move.accelT > 0 || move.decelT > 0;
    if (z !== 0 && ramps) topZAccel = Math.max(topZAccel, (move.accel * Math.abs(z)) / move.distance);
    if (z !== 0) {
      // A spiral lift is many moves up and one hop.
      if (z < 0 && lifted) bedHops++;
      lifted = z > 0;
    }
    // Moves without X and Y are the bed or the filament alone; their speeds are another matter.
    if (x === 0 && y === 0) return;
    if (move.origin !== 'file') {
      topFirmware = Math.max(topFirmware, move.cruiseV);
      if (ramps) topFirmwareAccel = Math.max(topFirmwareAccel, move.accel);
    } else {
      if (move.feature === 'travel') topTravel = Math.max(topTravel, move.cruiseV);
      else topPrint = Math.max(topPrint, move.cruiseV);
      if (ramps) topAccel = Math.max(topAccel, move.accel);
    }
    fastTime += secondsAbove(move, FAST_SPEED);
    for (const one of above) one.seconds += secondsAbove(move, one.speed);
  };
  const { total, layers, index }: Simulation = simulate(gcode, { onMove, ...options });
  return {
    time: total.time,
    printTime: total.printTime,
    travelTime: total.travelTime,
    toolChangeTime: total.toolChangeTime,
    waitTime: total.waitTime,
    layers: layers.length,
    height: layers.reduce((top, layer) => Math.max(top, layer.z), 0),
    layerHeight: layers.slice(1).reduce((most, layer) => Math.max(most, layer.height), 0),
    toolChanges: total.toolChanges,
    isU1: index.meta.isU1,
    complete: !breaksOff(gcode),
    wait: waitOf(gcode),
    filament: index.meta.filamentGrams,
    topPrint,
    topTravel,
    topFirmware,
    topAccel,
    topFirmwareAccel,
    topZAccel,
    hardStarts: total.hardStarts,
    joltsBy: total.hardStartsByFeature,
    bedHops,
    fastTime,
    above,
    partFan: total.partFanDuty,
    auxFan: total.auxFanDuty,
  };
}
