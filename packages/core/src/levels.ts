import type { LevelId, LimitChanges, QuietLevelId, QuietPolicy, SpeedBand } from './types.js';

/**
 * Limits the firmware starts a print with. Hush restores to these (or to whatever the
 * file itself last set) when a quiet stretch ends.
 * Source: Snapmaker `u1-klipper` commit ec74215 (firmware 2.2.0).
 */
export const STOCK = {
  /** `lava/printer.cfg` `[printer] max_velocity: 500`, mm/s. */
  maxVelocity: 500,
  /** `lava/printer.cfg` `[printer] max_accel: 20000`, mm/s^2. */
  maxAccel: 20000,
  /** `lava/printer.cfg` `[printer] square_corner_velocity: 8`, mm/s. */
  squareCornerVelocity: 8,
  /** `lava/printer.cfg` `[printer] max_z_velocity: 30`, mm/s. */
  maxZVelocity: 30,
  /** `lava/printer.cfg` `[printer] max_z_accel: 500`, mm/s^2. */
  maxZAccel: 500,
  /** `lava/printer.cfg` `[extruder…]` `fast_move_speed: 400`: how fast a toolhead is fetched and parked, mm/s. */
  dockSpeed: 400,
  /** `lava/fluidd.cfg` `INNER_PREEXTRUDE_FILAMENT` runs `M204 S10000`, mm/s^2. */
  preExtrudeAccel: 10000,
} as const;

/** Speed of the top cover's exhaust fan when a `SET_PURIFIER_MODE MODE=1` line names none (klippy/extras/purifier.py `_setup_cool_chamber_mode`). */
export const COVER_FAN_DEFAULT = 0.6;

/**
 * Lowest dock speed cap, mm/s. The cap is a top speed for every move, and two firmware
 * routines can run under it: `PRINT_END` calls `SM_PRINT_END_AUTO_UNLOAD_FILAMENT` when the
 * owner has chosen to unload filament at the end, and a print paused on a tool change runs
 * `INNER_RESUME` before the line that lifts the cap. Both wipe the nozzle with
 * `INNER_ROUGHLY_CLEAN_NOZZLE_BASE_DISCARD` at F10000, 166.7 mm/s (lava/fluidd.cfg). 170 keeps
 * that wipe at its designed speed; it is the same floor as `min_velocity` in firmware/hush.cfg.
 */
export const MIN_DOCK_SPEED = 170;

/**
 * Lowest Z speed cap, mm/s. A cancelled print leaves the Z limits it was running with, and
 * the next print homes Z with a stall-detection move at `[stepper_z] homing_speed: 10`
 * (lava/printer.cfg; klippy/extras/homing_xyz_override.py `_z_hop_move`), which the Z speed
 * limit slows like any other Z move (klippy/kinematics/corexy.py `check_move`). Same floor as
 * `min_z_velocity` in firmware/hush.cfg.
 */
export const MIN_Z_VELOCITY = 10;

/**
 * Built-in levels. The numbers are the "Quiet policies" table in docs/ARCHITECTURE.md;
 * they are starting values to be replaced by measurements from the noise meter.
 */
export const LEVELS: Record<LevelId, QuietPolicy> = {
  normal: {
    id: 'normal',
    label: 'Normal',
    description: 'Prints exactly as sliced.',
    travelSpeed: null,
    printSpeed: null,
    accel: null,
    squareCornerVelocity: null,
    zAccel: null,
    zVelocity: null,
    dockSpeed: null,
    auxFanMax: null,
    partFanMax: null,
    coverFanMax: null,
  },
  evening: {
    id: 'evening',
    label: 'Evening',
    description: 'Takes the edge off the fastest moves and the hardest starts and stops, for a small cost in print time.',
    // Stock profiles travel at 500 mm/s; 300 is the first step down.
    travelSpeed: 300,
    // Stock outer walls run at 200 mm/s, so this trims only infill and inner walls.
    printSpeed: 200,
    // Half the stock default_acceleration of 10,000 mm/s^2.
    accel: 5000,
    // Same as stock `square_corner_velocity: 8`; the evening level leaves cornering alone.
    squareCornerVelocity: 8,
    // Half of stock `max_z_accel: 500`, the same share the XY cap takes of the stock 10,000.
    // Corners of a move that also moves Z are worked out from both (klippy/toolhead.py
    // Move.calc_junction); at 300 they ran up to 1.1x faster than sliced.
    zAccel: 250,
    // Two thirds of stock `max_z_velocity: 30`.
    zVelocity: 20,
    // Below the dock's `fast_move_speed: 400` (lava/printer.cfg).
    dockSpeed: 300,
    auxFanMax: null,
    partFanMax: null,
    coverFanMax: null,
  },
  night: {
    id: 'night',
    label: 'Night',
    description: 'Slower travel, gentler acceleration and a calmer auxiliary fan, for prints that run while people sleep nearby.',
    // Owners report that halving travel speed alone cuts noise markedly (forum t/42545); this is below half.
    travelSpeed: 200,
    printSpeed: 140,
    // Owners report lower acceleration removes the motor whine (r/snapmaker); a quarter of stock.
    accel: 2500,
    squareCornerVelocity: 6,
    // Snapmaker wiki, Z "thump": "set the Z-axis acceleration to 200".
    zAccel: 200,
    // Half of stock `max_z_velocity: 30`.
    zVelocity: 15,
    // Half of the dock's `fast_move_speed: 400`.
    dockSpeed: 200,
    // At most half duty on the cavity fan; stock PLA profiles ask for 70 %.
    auxFanMax: 0.5,
    partFanMax: null,
    // Half of the 60 % every Snapmaker profile asks for, which owners call louder than the
    // printer. It is the lowest speed only: klippy/extras/purifier.py
    // `_handle_cool_chamber_mode` raises the fan as the chamber nears DESIRE_TEMP and runs it
    // flat out at ALARM_TEMP, and Hush leaves both temperatures as sliced.
    coverFanMax: 0.3,
  },
  silent: {
    id: 'silent',
    label: 'Silent',
    description: 'The slowest and gentlest setting, with the auxiliary fan off where the filament allows; prints take much longer.',
    travelSpeed: 120,
    printSpeed: 80,
    accel: 1200,
    // Klipper's own default square_corner_velocity.
    squareCornerVelocity: 5,
    zAccel: 150,
    // A third of stock `max_z_velocity: 30`, and no lower than MIN_Z_VELOCITY.
    zVelocity: 10,
    // MIN_DOCK_SPEED: lower would slow the firmware's own nozzle wipe.
    dockSpeed: MIN_DOCK_SPEED,
    // Off. `hush` raises this to 0.5 for filaments whose profile relies on the cavity fan.
    auxFanMax: 0,
    partFanMax: null,
    // Off until the firmware's own temperature control wants it.
    coverFanMax: 0,
  },
};

/** Quiet levels from quietest to loudest. */
export const QUIET_ORDER: ReadonlyArray<QuietLevelId> = ['silent', 'night', 'evening'];

/** True when a policy changes nothing, like `LEVELS.normal`. */
export function isIdentityPolicy(policy: QuietPolicy): boolean {
  return (
    policy.travelSpeed === null &&
    policy.printSpeed === null &&
    policy.accel === null &&
    policy.squareCornerVelocity === null &&
    policy.zAccel === null &&
    policy.zVelocity === null &&
    policy.dockSpeed === null &&
    policy.auxFanMax === null &&
    policy.partFanMax === null &&
    policy.coverFanMax === null &&
    (policy.avoidSpeeds ?? []).length === 0
  );
}

/** Speeds to keep out of, from slow to fast, with those that touch or overlap made one. */
export function joinBands(bands: readonly SpeedBand[]): SpeedBand[] {
  const joined: SpeedBand[] = [];
  for (const { from, to } of [...bands].sort((a, b) => a.from - b.from)) {
    const last = joined.at(-1);
    if (last && from <= last.to) last.to = Math.max(last.to, to);
    else joined.push({ from, to });
  }
  return joined;
}

/** Reads "120-180" or "120-180,280-320", from 20 to 500 mm/s. Null when it is not that. */
export function readBands(text: string): SpeedBand[] | null {
  const bands: SpeedBand[] = [];
  for (const part of text.split(',')) {
    const [, from, to] = /^\s*(\d+)\s*[-\u2013]\s*(\d+)\s*$/.exec(part) ?? [];
    const band = { from: Number(from), to: Number(to) };
    if (!(band.from >= 20 && band.to > band.from && band.to <= STOCK.maxVelocity)) return null;
    bands.push(band);
  }
  return joinBands(bands);
}

/** The text `readBands` reads. */
export const writeBands = (bands: readonly SpeedBand[]): string => bands.map(({ from, to }) => `${from}-${to}`).join(',');

/** "120 to 180 and 280 to 320" */
export function bandsText(bands: readonly SpeedBand[]): string {
  const texts = bands.map(({ from, to }) => `${from} to ${to}`);
  return texts.length > 1 ? `${texts.slice(0, -1).join(', ')} and ${texts.at(-1)}` : (texts[0] ?? '');
}

/** The speed a move runs at when it was to run at `speed`. */
export function steerSpeed(speed: number, bands: readonly SpeedBand[]): number {
  for (const { from, to } of bands) if (speed > from && speed < to) return from;
  return speed;
}

export const OWN_LIMITS = 'own';

/** An owner's own limits: a built-in level with some of its numbers changed. */
export function ownLimits(level: QuietLevelId, changes: LimitChanges): QuietPolicy {
  const base = LEVELS[level];
  const { description: _, ...caps } = base;
  const own: QuietPolicy = { ...caps, ...changes, id: OWN_LIMITS, label: 'Own limits' };
  // The dock moves are travel too, down to the speed the firmware's own nozzle wipe needs.
  if (changes.travelSpeed !== undefined) {
    own.dockSpeed = changes.travelSpeed === null ? null : Math.max(MIN_DOCK_SPEED, Math.min(changes.travelSpeed, STOCK.dockSpeed));
  }
  if (own.avoidSpeeds) {
    own.avoidSpeeds = joinBands(own.avoidSpeeds);
    if (own.dockSpeed !== null) own.dockSpeed = Math.max(MIN_DOCK_SPEED, steerSpeed(own.dockSpeed, own.avoidSpeeds));
  }
  validatePolicy(own);
  return own;
}

function check(name: string, value: number | null, min: number, max: number, inclusiveMin: boolean): void {
  if (value === null) return;
  const lowOk = inclusiveMin ? value >= min : value > min;
  if (!Number.isFinite(value) || !lowOk || value > max) {
    throw new RangeError(`Quiet policy: ${name} is ${value}, which the firmware would reject or which is unsafe.`);
  }
}

function floor(name: string, value: number | null, min: number, why: string): void {
  if (value !== null && value < min) {
    throw new RangeError(`Quiet policy: ${name} is ${value}, below ${min}: ${why}`);
  }
}

/**
 * Reject caps the firmware would refuse (`F0`, `VELOCITY=0`), that would stall a print, or
 * that would also slow a firmware routine that needs its speed. Apart from those two floors
 * the lower bounds are deliberately loose; they exist to catch unit mistakes.
 */
export function validatePolicy(policy: QuietPolicy): void {
  if (!/^[A-Za-z0-9_.-]{1,32}$/.test(policy.id)) {
    throw new RangeError(`Quiet policy: id "${policy.id}" must be 1-32 characters of A-Z, a-z, 0-9, "_", "." or "-".`);
  }
  check('travelSpeed', policy.travelSpeed, 1, 1000, true);
  check('printSpeed', policy.printSpeed, 1, 1000, true);
  check('accel', policy.accel, 50, 100000, true);
  check('squareCornerVelocity', policy.squareCornerVelocity, 0, 100, true);
  check('zAccel', policy.zAccel, 10, 10000, true);
  check('zVelocity', policy.zVelocity, 1, 1000, true);
  floor('zVelocity', policy.zVelocity, MIN_Z_VELOCITY, 'a cancelled print would leave Z homing of the next print slower than the firmware homes it.');
  check('dockSpeed', policy.dockSpeed, 10, 1000, true);
  floor('dockSpeed', policy.dockSpeed, MIN_DOCK_SPEED, "the cap would also slow the firmware's own nozzle wipe (166.7 mm/s).");
  check('auxFanMax', policy.auxFanMax, 0, 1, true);
  check('partFanMax', policy.partFanMax, 0, 1, true);
  check('coverFanMax', policy.coverFanMax, 0, 1, true);
  let before = 0;
  for (const { from, to } of policy.avoidSpeeds ?? []) {
    check('avoidSpeeds', from, 10, 1000, true);
    check('avoidSpeeds', to, from, 1000, false);
    if (from <= before) throw new RangeError('Quiet policy: avoidSpeeds have to run from slow to fast without touching.');
    before = to;
  }
}
