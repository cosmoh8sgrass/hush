/**
 * Where the head is, how fast it goes and what its motors would hum, at any moment of a
 * planned layer. Everything here is worked out from the planner's trapezoids; nothing is
 * recorded and nothing is guessed except the loudness, which is the same for every move.
 */
import { TRACE_KIND, TRACE_STRIDE, type MotionTrace } from '@u1-hush/sim';
import { FULL_STEPS_PER_MM } from '../lib/physics';

const START = 0;
const X = 1;
const Y = 2;
const Z = 3;
const DX = 4;
const DY = 5;
const DZ = 6;
const START_V = 7;
const CRUISE_V = 8;
const END_V = 9;
const ACCEL_T = 10;
const CRUISE_T = 11;
const DECEL_T = 12;
const KIND = 13;

/**
 * Full steps of the bed motor per mm: `lava/printer.cfg` `[stepper_z]` has 8 mm per turn behind a
 * 3:1 gear, and Klipper's default is 200 full steps per turn.
 */
export const Z_FULL_STEPS_PER_MM = (200 * 3) / 8;

export function moveCount(trace: MotionTrace): number {
  return trace.moves.length / TRACE_STRIDE;
}

/** Index of the move running at `t`, or of the last one before it. -1 before the first. */
export function moveIndexAt(trace: MotionTrace, t: number): number {
  let low = 0;
  let high = moveCount(trace) - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if ((trace.moves[mid * TRACE_STRIDE + START] as number) <= t) {
      found = mid;
      low = mid + 1;
    } else high = mid - 1;
  }
  return found;
}

export interface Segment {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Top speed of the move, mm/s. */
  speed: number;
  kind: number;
}

export function segmentOf(trace: MotionTrace, index: number): Segment {
  const m = trace.moves;
  const o = index * TRACE_STRIDE;
  const x0 = m[o + X] as number;
  const y0 = m[o + Y] as number;
  return { x0, y0, x1: x0 + (m[o + DX] as number), y1: y0 + (m[o + DY] as number), speed: m[o + CRUISE_V] as number, kind: m[o + KIND] as number };
}

export interface Head {
  x: number;
  y: number;
  z: number;
  /** mm/s along the move. 0 while the head waits or only moves filament. */
  speed: number;
}

/** Share of the move done and the speed, `t` seconds into it. */
function along(m: Float32Array, o: number, t: number): { share: number; speed: number } {
  const v0 = m[o + START_V] as number;
  const v1 = m[o + CRUISE_V] as number;
  const v2 = m[o + END_V] as number;
  const accelT = m[o + ACCEL_T] as number;
  const cruiseT = m[o + CRUISE_T] as number;
  const decelT = m[o + DECEL_T] as number;
  const accelD = ((v0 + v1) / 2) * accelT;
  const cruiseD = v1 * cruiseT;
  const total = accelD + cruiseD + ((v1 + v2) / 2) * decelT;
  if (total <= 0) return { share: 1, speed: 0 };
  let d: number;
  let speed: number;
  if (t < accelT) {
    speed = v0 + ((v1 - v0) * t) / accelT;
    d = ((v0 + speed) / 2) * t;
  } else if (t < accelT + cruiseT) {
    speed = v1;
    d = accelD + v1 * (t - accelT);
  } else if (t < accelT + cruiseT + decelT) {
    const u = t - accelT - cruiseT;
    speed = v1 + ((v2 - v1) * u) / decelT;
    d = accelD + cruiseD + ((v1 + speed) / 2) * u;
  } else {
    // Past the end of the move: the head waits where it ended.
    return { share: 1, speed: 0 };
  }
  return { share: d / total, speed };
}

export function headAt(trace: MotionTrace, t: number): Head {
  const m = trace.moves;
  const index = Math.max(0, moveIndexAt(trace, t));
  const o = index * TRACE_STRIDE;
  const { share, speed } = along(m, o, Math.max(0, t - (m[o + START] as number)));
  return {
    x: (m[o + X] as number) + share * (m[o + DX] as number),
    y: (m[o + Y] as number) + share * (m[o + DY] as number),
    z: (m[o + Z] as number) + share * (m[o + DZ] as number),
    speed: (m[o + KIND] as number) === TRACE_KIND.filament ? 0 : speed,
  };
}

/** Full steps per second of the busier X/Y motor at `t`. On a CoreXY the motors turn with X + Y and X − Y. */
export function motorToneAt(trace: MotionTrace, t: number): number {
  const index = moveIndexAt(trace, t);
  if (index < 0) return 0;
  const o = index * TRACE_STRIDE;
  const m = trace.moves;
  const dx = m[o + DX] as number;
  const dy = m[o + DY] as number;
  const length = Math.hypot(dx, dy, m[o + DZ] as number);
  if (length === 0) return 0;
  const { speed } = along(m, o, t - (m[o + START] as number));
  return ((Math.abs(dx) + Math.abs(dy)) / length) * speed * FULL_STEPS_PER_MM;
}

/** Below this many full steps per second a motor is not a tone but single ticks, and is left silent. */
const FADE_BELOW_HZ = 60;
/** Peak of one voice. Three voices can add up without reaching full scale. */
const VOICE_LEVEL = 0.25;

/**
 * The hum of the two X/Y motors and the bed motor, one sine each: a full cycle per full step
 * of the motor, so pitch and rhythm come straight from the planned positions. Every move is
 * equally loud, on purpose: how loud a real U1 is has not been measured.
 */
export function motorSound(trace: MotionTrace, sampleRate: number): Float32Array<ArrayBuffer> {
  const samples = new Float32Array(Math.ceil(trace.duration * sampleRate));
  const m = trace.moves;
  const count = moveCount(trace);
  // Phases in turns, carried from move to move so that a tone never jumps at a corner.
  const phase = [0, 0, 0];
  for (let i = 0; i < count; i++) {
    const o = i * TRACE_STRIDE;
    if ((m[o + KIND] as number) === TRACE_KIND.filament) continue;
    const dx = m[o + DX] as number;
    const dy = m[o + DY] as number;
    const dz = m[o + DZ] as number;
    const length = Math.hypot(dx, dy, dz);
    if (length === 0) continue;
    const start = m[o + START] as number;
    const seconds = (m[o + ACCEL_T] as number) + (m[o + CRUISE_T] as number) + (m[o + DECEL_T] as number);
    const steps = [(dx + dy) * FULL_STEPS_PER_MM, (dx - dy) * FULL_STEPS_PER_MM, dz * Z_FULL_STEPS_PER_MM];
    const from = Math.max(0, Math.ceil(start * sampleRate));
    const to = Math.min(samples.length, Math.ceil((start + seconds) * sampleRate));
    for (let s = from; s < to; s++) {
      const { share, speed } = along(m, o, s / sampleRate - start);
      let value = 0;
      for (let voice = 0; voice < 3; voice++) {
        const hz = (Math.abs(steps[voice] as number) / length) * speed;
        if (hz === 0) continue;
        value += Math.min(1, hz / FADE_BELOW_HZ) * Math.sin(2 * Math.PI * ((phase[voice] as number) + share * (steps[voice] as number)));
      }
      samples[s] = VOICE_LEVEL * value;
    }
    for (let voice = 0; voice < 3; voice++) phase[voice] = ((phase[voice] as number) + (steps[voice] as number)) % 1;
  }
  return samples;
}

/** High enough for the highest tone a U1 motor makes at 500 mm/s on a diagonal, 3.5 kHz. */
const SOUND_RATE = 16000;

/** The hum of a whole trace, ready to be started at any moment of it. */
export function motorSource(context: AudioContext, trace: MotionTrace): AudioBufferSourceNode {
  const samples = motorSound(trace, SOUND_RATE);
  const buffer = context.createBuffer(1, samples.length, SOUND_RATE);
  buffer.copyToChannel(samples, 0);
  const source = context.createBufferSource();
  source.buffer = buffer;
  return source;
}

export interface Bounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** The area the moves cover. */
export function boundsOf(trace: MotionTrace): Bounds {
  const b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  for (let i = 0; i < moveCount(trace); i++) {
    const s = segmentOf(trace, i);
    b.minX = Math.min(b.minX, s.x0, s.x1);
    b.maxX = Math.max(b.maxX, s.x0, s.x1);
    b.minY = Math.min(b.minY, s.y0, s.y1);
    b.maxY = Math.max(b.maxY, s.y0, s.y1);
  }
  return b;
}

/** The first `count` moves as a trace of their own, which ends where the next move would begin. */
export function clip(trace: MotionTrace, count: number): MotionTrace {
  const n = Math.min(count, moveCount(trace));
  const next = n < moveCount(trace) ? (trace.moves[n * TRACE_STRIDE + START] as number) : trace.duration;
  return { moves: trace.moves.slice(0, n * TRACE_STRIDE), duration: next };
}

/** The moves that begin between two moments, at the times they have in the whole trace. */
export function partOf(trace: MotionTrace, from: number, to: number): MotionTrace {
  const last = Math.max(0, moveIndexAt(trace, to - 1e-3));
  return { moves: trace.moves.subarray(Math.max(0, moveIndexAt(trace, from)) * TRACE_STRIDE, (last + 1) * TRACE_STRIDE), duration: trace.duration };
}
