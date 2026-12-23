import type { ExposureBins, MachineModel } from './types.js';

/**
 * The stock U1 on firmware 2.2.0. Every number is read from Snapmaker's shipped
 * `lava/printer.cfg` (u1-klipper commit ec74215) unless the comment says otherwise.
 */
export const U1_MACHINE: MachineModel = {
  name: 'Snapmaker U1',
  firmware: '2.2.0 (u1-klipper ec74215)',
  // [printer] max_velocity: 500
  maxVelocity: 500,
  // [printer] max_accel: 20000
  maxAccel: 20000,
  // [printer] square_corner_velocity: 8
  squareCornerVelocity: 8,
  // [printer] sets neither minimum_cruise_ratio nor max_accel_to_decel, so
  // klippy/toolhead.py ToolHead.__init__ keeps its default of 0.5.
  minCruiseRatio: 0.5,
  // [printer] max_z_velocity: 30
  maxZVelocity: 30,
  // [printer] max_z_accel: 500
  maxZAccel: 500,
  extruder: {
    // [extruder] max_extrude_only_velocity: 100 (same in extruder1..3)
    maxExtrudeOnlyVelocity: 100,
    // [extruder] max_extrude_only_accel: 5000 (same in extruder1..3)
    maxExtrudeOnlyAccel: 5000,
    // [extruder] has no instantaneous_corner_velocity, so
    // klippy/kinematics/extruder.py PrinterExtruder.__init__ keeps its default of 1.
    instantCornerVelocity: 1,
    // klippy/extras/flow_calibrator.py DEFAULT_K, applied to all four extruders at klippy:ready
    pressureAdvance: 0.02,
    // [extruder] has no pressure_advance_smooth_time; ExtruderStepper.__init__ defaults it to 0.040
    pressureAdvanceSmoothTime: 0.04,
  },
  // [input_shaper] mzv at 54 Hz (X) and 47.5 Hz (Y), damping 0.1 by default. kin_shaper.c keeps
  // max(pre_active, post_active) of the slower axis: 0.4267 / (47.5 * sqrt(1 - 0.1^2)).
  inputShaperWindow: 0.00903,
  // [gcode_arcs] resolution: 0.5
  arcResolution: 0.5,
  toolChange: {
    // xy_park_position of [extruder], [extruder1], [extruder2], [extruder3]
    parkX: [35.0, 102.7, 170.2, 237.7],
    parkY: 332.2,
    // y_idle_position: 250 (all four)
    idleY: 250,
    // fast_move_speed: 400, slow_move_speed: 60, grab_speed: 10, switch_accel: 5000 (all four)
    fastMoveSpeed: 400,
    slowMoveSpeed: 60,
    grabSpeed: 10,
    switchAccel: 5000,
    // extruder_grab_dir: True for [extruder], False for the other three
    grabDir: [true, false, false, false],
    // horizontal_move_x: 10, retract_x_dist: 1.5, insertion_buffer_dist: 5 (all four)
    horizontalMoveX: 10,
    retractXDist: 1.5,
    insertionBufferDist: 5,
    // klippy/kinematics/extruder.py cmd_MOVE_TO_XY_IDLE_POSITION: SPEED defaults to 200
    idleMoveSpeed: 200,
  },
  waits: {
    // Estimate. Homing, bed and nozzle heating, feeding, flow calibration, nozzle cleaning and a
    // bed mesh; nothing in the file says how long they take.
    startBlock: 420,
    // Estimate for a 0.4 mm hotend heating at full power.
    hotendHeatRate: 4,
    // Sensor retries (`toolhead.dwell(0.2)` loops in _cmd_SWITCH_EXTRUDER) do not happen on a healthy
    // machine, and the buffer restart is covered by drainLatency.
    toolChangeOverhead: 0,
    // klippy/toolhead.py: after wait_moves() the next move is scheduled BUFFER_TIME_START (0.250 s)
    // ahead of the clock, and wait_moves itself polls every 0.100 s (0.05 s late on average).
    drainLatency: 0.3,
    // Estimate for an idle hotend with its heat-break fan running.
    hotendCoolRate: 1.5,
    ambientTemp: 25,
  },
};

/**
 * The same machine with every real-time wait removed. This is what Klipper computes in batch
 * mode (no clock, heaters never waited for), so it is the model to compare against `verify/`.
 */
export const U1_MACHINE_BATCH: MachineModel = {
  ...U1_MACHINE,
  waits: {
    startBlock: 0,
    hotendHeatRate: Infinity,
    toolChangeOverhead: 0,
    drainLatency: 0,
    hotendCoolRate: 0,
    ambientTemp: 25,
    // A batch run boots the firmware for each file.
    discardCounter: 1,
  },
};

/** Histogram edges shared by every MotionStats block. Values above the last edge land in the last bin. */
export const EXPOSURE_BINS: ExposureBins = {
  // Every 10 mm/s, because owners name the speeds their printer is loud at in tens.
  velocity: Array.from({ length: 50 }, (_, i) => (i + 1) * 10),
  accel: [500, 1000, 2000, 3000, 5000, 7500, 10000, 15000, 20000],
};
