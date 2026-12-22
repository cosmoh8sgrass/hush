import { simulate } from '@u1-hush/sim';
import type { PlannedMove, Simulation } from '@u1-hush/sim';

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
  toolChanges: number;
  isU1: boolean;
  /** Highest speeds reached, mm/s: while printing, on travel moves, and in the firmware's own routines (0 when it has none). */
  topPrint: number;
  topTravel: number;
  topFirmware: number;
  /** Highest accelerations used, mm/s²: on moves of the file, in the firmware's own routines, and of the bed. */
  topAccel: number;
  topFirmwareAccel: number;
  topZAccel: number;
  /** Starts and stops above HARD_ACCEL that change the speed by HARD_STEP or more. */
  hardStarts: number;
  /** Seconds in motion above each of the speeds asked for. */
  above: Array<{ speed: number; seconds: number }>;
  /** Average duty of the fans over the print, 0 to 1. */
  partFan: number;
  auxFan: number;
}

/** mm/s². The slicer's own travel and infill go to 10,000 and more; the firmware's dock moves use 5,000. */
export const HARD_ACCEL = 5000;
/** mm/s. The planner also makes tiny corrections of speed in every curve. Those are not starts. */
export const HARD_STEP = 20;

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

export function profileOf(gcode: Uint8Array, speeds: readonly number[], onProgress?: (fraction: number) => void): Profile {
  const above = speeds.map((speed) => ({ speed, seconds: 0 }));
  let topPrint = 0;
  let topTravel = 0;
  let topFirmware = 0;
  let topAccel = 0;
  let topFirmwareAccel = 0;
  let topZAccel = 0;
  let hardStarts = 0;
  const onMove = (move: PlannedMove): void => {
    const [x, y, z] = move.delta;
    const ramps = move.accelT > 0 || move.decelT > 0;
    if (z !== 0 && ramps) topZAccel = Math.max(topZAccel, (move.accel * Math.abs(z)) / move.distance);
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
    if (move.accel > HARD_ACCEL) {
      if (move.accelT > 0 && move.cruiseV - move.startV >= HARD_STEP) hardStarts += 1;
      if (move.decelT > 0 && move.cruiseV - move.endV >= HARD_STEP) hardStarts += 1;
    }
    for (const one of above) one.seconds += secondsAbove(move, one.speed);
  };
  const sim: Simulation = simulate(gcode, { onMove, ...(onProgress === undefined ? {} : { onProgress }) });
  const { total } = sim;
  return {
    time: total.time,
    printTime: total.printTime,
    travelTime: total.travelTime,
    toolChangeTime: total.toolChangeTime,
    waitTime: total.waitTime,
    layers: sim.layers.length,
    toolChanges: total.toolChanges,
    isU1: sim.index.meta.isU1,
    topPrint,
    topTravel,
    topFirmware,
    topAccel,
    topFirmwareAccel,
    topZAccel,
    hardStarts,
    above,
    partFan: total.partFanDuty,
    auxFan: total.auxFanDuty,
  };
}
