/**
 * Numbers that follow exactly from the U1's own configuration, for the "Why slower is quieter"
 * section. The derivation, with every source line, is docs/WHY-QUIETER.md.
 * Source: Snapmaker `u1-klipper` commit ec74215 (firmware 2.2.0).
 */

/** `lava/printer.cfg` `[stepper_x]` and `[stepper_y]` `rotation_distance: 40`: mm of belt per motor turn. */
const XY_ROTATION_DISTANCE = 40;

/** Not set in `lava/printer.cfg`, so Klipper's default (`klippy/stepper.py`, `full_steps_per_rotation`). */
const FULL_STEPS_PER_ROTATION = 200;

/** One full step moves the belt 40 / 200 = 0.2 mm, so 5 full steps per mm. */
export const FULL_STEPS_PER_MM = FULL_STEPS_PER_ROTATION / XY_ROTATION_DISTANCE;

/**
 * What the sliced file asks for: `default_acceleration = 10000` and `travel_acceleration = 10000` in the
 * U1 profile of every committed sample. The firmware's own `max_accel` (20,000) is never the one in force.
 */
export const SLICED_XY_ACCEL = 10000;

/** `lava/printer.cfg` `[extruder]` `fast_move_speed: 400`: the dock moves' top speed. */
export const DOCK_FAST_MOVE_SPEED = 400;

/**
 * Full steps per second of the busier motor for a move at `speed` mm/s, as [along X or Y, on a 45° diagonal].
 * On a CoreXY each motor drives X + Y or X − Y (`klippy/chelper/kin_corexy.c`), so a diagonal turns one motor
 * √2 times faster than the nozzle moves, while the speed limit applies to the nozzle.
 */
export function fullStepRate(speed: number): [number, number] {
  const alongAxis = speed * FULL_STEPS_PER_MM;
  return [alongAxis, alongAxis * Math.SQRT2];
}

/** "2.5–3.5" for a pair of rates in Hz, in kHz to two significant figures. */
export function formatKiloHertzRange([low, high]: [number, number]): string {
  const kHz = (hz: number): string => (hz / 1000).toPrecision(2);
  return `${kHz(low)}–${kHz(high)}`;
}

/**
 * A cap as a share of the stock value, for forces (F = m × a) and corner kicks (Δv ∝ corner speed):
 * "1", "0.5", "0.25", "0.12", "0.63". The mass is the same at every level, so it cancels.
 */
export function formatShare(value: number, stock: number): string {
  const share = value / stock;
  if (share === 1) return '1';
  return share >= 0.1 ? String(Number(share.toPrecision(2))) : share.toPrecision(1);
}
