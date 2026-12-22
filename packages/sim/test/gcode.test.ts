/**
 * G-code state, arcs, flush behaviour and the tool-change replay, checked through `simulate`
 * on small synthetic files. Limits are the stock U1's: 500 mm/s, 20000 mm/s^2,
 * accel_to_decel 10000, square corner velocity 8. The batch model is used so that only
 * planned motion and the firmware's own print-time arithmetic show up in the numbers.
 */
import { describe, expect, it } from 'vitest';
import { U1_MACHINE, U1_MACHINE_BATCH } from '../src/index.js';
import type { MachineModel } from '../src/index.js';
import { duration, oneLayer, run } from './helpers.js';

/** The printer model with the start block taken out, so layer times can be read directly. */
const PRINTER: MachineModel = { ...U1_MACHINE, waits: { ...U1_MACHINE.waits, startBlock: 0 } };

// 50 mm at 100 mm/s from rest to rest at 20000 mm/s^2: 0.005 s ramps of 0.25 mm, 49.5 mm of cruise.
const T_50MM = 0.005 + 0.495 + 0.005;

describe('feed rate and speed factor', () => {
  it('F is mm/min and stays in force', () => {
    const { sim, moves } = run(oneLayer(['G1 X100 F6000', 'G1 Y100']));
    expect(moves[0]!.cruiseV).toBeCloseTo(100, 9);
    expect(moves[1]!.cruiseV).toBeCloseTo(100, 9);
    expect(sim.warnings).toEqual([]);
  });

  it('M220 S50 halves the speed of later moves', () => {
    // 50 mm/s: ramps 0.0025 s over 0.0625 mm, cruise 99.875/50 s.
    const { sim, moves } = run(oneLayer(['M220 S50', 'G1 X100 F6000']));
    expect(moves[0]!.cruiseV).toBeCloseTo(50, 9);
    expect(sim.layers[0]!.stats.time).toBeCloseTo(2.0025, 9);
  });

  it('M220 rescales the feed rate already in force', () => {
    const { moves } = run(oneLayer(['G1 X100 F6000', 'M220 S50', 'G1 X200', 'M220 S200', 'G1 X300']));
    expect(moves.map((move) => Math.round(move.cruiseV))).toEqual([100, 50, 200]);
  });

  it('M220 B backs the factor up and M220 R restores it (fork additions)', () => {
    const { moves } = run(oneLayer(['G1 X100 F6000', 'M220 B S50', 'G1 X200', 'M220 R', 'G1 X300']));
    expect(moves.map((move) => Math.round(move.cruiseV))).toEqual([100, 50, 100]);
  });

  it('a move is capped at max_velocity', () => {
    // F60000 asks for 1000 mm/s; 500 is allowed: ramps 0.025 s over 6.25 mm, cruise 287.5/500 s.
    const { sim, moves } = run(oneLayer(['G1 X300 F60000']));
    expect(moves[0]!.cruiseV).toBeCloseTo(500, 9);
    expect(sim.layers[0]!.stats.time).toBeCloseTo(0.625, 9);
    expect(sim.layers[0]!.stats.peakVelocity).toBeCloseTo(500, 9);
  });

  it('SET_VELOCITY_LIMIT VELOCITY lowers the cap', () => {
    // 200 mm/s: ramps 0.01 s over 1 mm, cruise 298/200 s.
    const { sim } = run(oneLayer(['SET_VELOCITY_LIMIT VELOCITY=200', 'G1 X300 F60000']));
    expect(sim.layers[0]!.stats.time).toBeCloseTo(1.51, 9);
  });
});

describe('acceleration commands', () => {
  it('M204 S sets max_accel', () => {
    // 100 mm at 100 mm/s with 1000 mm/s^2: 0.1 + 0.9 + 0.1.
    const { sim, moves } = run(oneLayer(['M204 S1000', 'G1 X100 F6000']));
    expect(moves[0]!.accel).toBe(1000);
    expect(sim.layers[0]!.stats.time).toBeCloseTo(1.1, 9);
    expect(sim.layers[0]!.stats.peakAccel).toBe(1000);
  });

  it('M204 P T takes the lower of the two, and a bare M204 changes nothing', () => {
    const { sim, moves } = run(oneLayer(['M204 P2000 T3000', 'G1 X100 F6000', 'M204', 'G1 X200']));
    expect(moves.map((move) => move.accel)).toEqual([2000, 2000]);
    expect(sim.warnings.map((warning) => warning.code)).toEqual(['invalid-m204']);
  });

  it('ACCEL_TO_DECEL sets how fast a short move may peak', () => {
    // 2 mm at 1000 mm/s^2: v^2 = 2 * accel_to_decel, so 44.72 mm/s at 1000 and 31.62 mm/s at 500.
    const full = run(oneLayer(['SET_VELOCITY_LIMIT ACCEL=1000 ACCEL_TO_DECEL=1000', 'G1 X2 F6000']));
    const half = run(oneLayer(['SET_VELOCITY_LIMIT ACCEL=1000 ACCEL_TO_DECEL=500', 'G1 X2 F6000']));
    const ratio = run(oneLayer(['SET_VELOCITY_LIMIT ACCEL=1000 MINIMUM_CRUISE_RATIO=0.5', 'G1 X2 F6000']));
    expect(full.moves[0]!.cruiseV).toBeCloseTo(Math.sqrt(2000), 9);
    expect(half.moves[0]!.cruiseV).toBeCloseTo(Math.sqrt(1000), 9);
    expect(ratio.moves[0]!.cruiseV).toBeCloseTo(Math.sqrt(1000), 9);
    expect(full.sim.layers[0]!.stats.time).toBeCloseTo(0.0894427191, 9);
    expect(half.sim.layers[0]!.stats.time).toBeCloseTo(0.0948683298, 9);
  });

  it('M204 after ACCEL_TO_DECEL keeps the cruise ratio, as the firmware does', () => {
    // ACCEL 1000 with ACCEL_TO_DECEL 500 is a ratio of 0.5; M204 S4000 then gives 2000:
    // v^2 = 2 * 2000 for the 2 mm move.
    const { moves } = run(oneLayer(['SET_VELOCITY_LIMIT ACCEL=1000 ACCEL_TO_DECEL=500', 'M204 S4000', 'G1 X2 F6000']));
    expect(moves[0]!.cruiseV).toBeCloseTo(Math.sqrt(4000), 9);
  });

  it('SQUARE_CORNER_VELOCITY sets the speed through a 90 degree corner', () => {
    const stock = run(oneLayer(['G1 X50 F6000', 'G1 Y50']));
    const slow = run(oneLayer(['SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=3', 'G1 X50 F6000', 'G1 Y50']));
    expect(stock.moves[0]!.endV).toBeCloseTo(8, 9);
    expect(slow.moves[0]!.endV).toBeCloseTo(3, 9);
  });

  it('a value the firmware rejects leaves the limits alone', () => {
    const { sim, moves } = run(oneLayer(['SET_VELOCITY_LIMIT VELOCITY=0', 'G1 X300 F60000']));
    expect(moves[0]!.cruiseV).toBeCloseTo(500, 9);
    expect(sim.warnings.map((warning) => warning.code)).toEqual(['invalid-limit']);
  });

  it('the stock Z limits apply to a layer change', () => {
    // 10 mm of Z asked at 100 mm/s: 30 mm/s and 500 mm/s^2, 0.06 + 8.2/30 + 0.06.
    const { sim, moves } = run(oneLayer(['G1 Z10 F6000']));
    expect(moves[0]!.cruiseV).toBeCloseTo(30, 9);
    expect(moves[0]!.accel).toBe(500);
    expect(sim.layers[0]!.stats.time).toBeCloseTo(0.06 + 8.2 / 30 + 0.06, 9);
    expect(sim.layers[0]!.stats.zPeakVelocity).toBeCloseTo(30, 9);
    expect(sim.layers[0]!.stats.zPeakAccel).toBe(500);
  });

  it('SET_MAX_Z_ACCEL A= and SET_MAX_Z_VELOCITY V= change the Z limits (fork commands)', () => {
    // 10 mm/s and 100 mm/s^2: ramps 0.1 s over 0.5 mm, cruise 9/10 s.
    const { sim, moves } = run(oneLayer(['SET_MAX_Z_ACCEL A=100', 'SET_MAX_Z_VELOCITY V=10', 'G1 Z10 F6000']));
    expect(moves[0]!.cruiseV).toBeCloseTo(10, 9);
    expect(moves[0]!.accel).toBe(100);
    expect(sim.layers[0]!.stats.time).toBeCloseTo(1.1, 9);
    expect(sim.warnings).toEqual([]);
  });
});

describe('coordinates', () => {
  it('G91 makes X, Y, Z and E relative; G90 makes them absolute again', () => {
    const { moves } = run(oneLayer(['G91', 'G1 X10 Y5 F6000', 'G1 X10 Y5', 'G90', 'G1 X5 Y5']));
    expect(moves.map((move) => move.delta.slice(0, 2))).toEqual([
      [10, 5],
      [10, 5],
      [-15, -5],
    ]);
  });

  it('M82 makes E absolute, G92 E0 resets it, M83 makes it relative', () => {
    const { moves } = run(
      oneLayer(['M82', 'G1 X10 E1 F6000', 'G1 X20 E2', 'G92 E0', 'G1 X30 E1', 'M83', 'G1 X40 E1', 'G1 X50 E1']),
    );
    expect(moves).toHaveLength(5);
    for (const move of moves) expect(move.delta[3]).toBeCloseTo(1, 12);
  });

  it('G92 moves the origin without stopping the head', () => {
    const { moves } = run(oneLayer(['G1 X50 F6000', 'G92 X0', 'G1 X50']));
    expect(moves[1]!.delta[0]).toBeCloseTo(50, 12);
    expect(moves[0]!.endV).toBeCloseTo(100, 9);
  });

  it('M221 scales extrusion', () => {
    const { moves } = run(oneLayer(['M221 S50', 'G1 X10 E1 F6000']));
    expect(moves[0]!.delta[3]).toBeCloseTo(0.5, 12);
  });

  it('labels moves with the slicer feature, and moves without extrusion as travel', () => {
    const { sim, moves } = run(
      oneLayer([';TYPE:Outer wall', 'G1 X50 E2 F6000', 'G1 X100 F6000', ';TYPE:Sparse infill', 'G1 X150 E2', 'G1 E-0.8 F1800']),
    );
    expect(moves.map((move) => move.feature)).toEqual(['outer-wall', 'travel', 'infill', 'travel']);
    const stats = sim.layers[0]!.stats;
    expect(Object.keys(stats.secondsByFeature).sort()).toEqual(['infill', 'outer-wall', 'travel']);
    expect(stats.printTime + stats.travelTime).toBeCloseTo(stats.time, 12);
    expect(stats.distance).toBeCloseTo(150, 9);
    expect(stats.travelDistance).toBeCloseTo(50, 9);
  });
});

describe('arcs (gcode_arcs.py, resolution 0.5 mm)', () => {
  it('a quarter circle of radius 10 becomes 31 chords', () => {
    // Arc length 5 pi = 15.708 mm -> floor(15.708 / 0.5) = 31 segments of 20 sin(pi/124) mm.
    const { moves } = run(oneLayer(['G1 X10 F6000', 'G3 X0 Y10 I-10 J0']));
    const arc = moves.slice(1);
    expect(arc).toHaveLength(31);
    const length = arc.reduce((sum, move) => sum + move.distance, 0);
    expect(length).toBeCloseTo(620 * Math.sin(Math.PI / 124), 9);
    for (const move of arc) expect(move.distance).toBeCloseTo(20 * Math.sin(Math.PI / 124), 9);
    // Ends exactly on the commanded point.
    expect(arc.reduce((sum, move) => sum + move.delta[0], 0)).toBeCloseTo(-10, 9);
    expect(arc.reduce((sum, move) => sum + move.delta[1], 0)).toBeCloseTo(10, 9);
  });

  it('the same end point clockwise is the other three quarters: 94 chords', () => {
    // 15 pi = 47.124 mm -> 94 segments.
    const { moves } = run(oneLayer(['G1 X10 F6000', 'G2 X0 Y10 I-10 J0']));
    expect(moves.slice(1)).toHaveLength(94);
    // Clockwise from (10, 0) starts downwards.
    expect(moves[1]!.delta[1]).toBeLessThan(0);
  });

  it('no end point means a full circle: 125 chords', () => {
    // 20 pi = 62.83 mm -> 125 segments.
    const { moves } = run(oneLayer(['G1 X10 F6000', 'G2 I-10']));
    const arc = moves.slice(1);
    expect(arc).toHaveLength(125);
    expect(arc.reduce((sum, move) => sum + move.distance, 0)).toBeCloseTo(125 * 20 * Math.sin(Math.PI / 125), 9);
  });

  it('a spiral Z hop counts the climb in its length', () => {
    // The slicer's hop: radius hypot(1.034, 0.642) = 1.2171, one turn = 7.647 mm, climbing 0.45 mm:
    // hypot(7.647, 0.45) = 7.660 mm -> 15 segments of 0.03 mm Z each.
    const { moves } = run(oneLayer(['G1 X50 Y50 Z0.2 F6000', 'G3 Z.65 I-1.034 J.642 P1 F30000']));
    const arc = moves.slice(1);
    expect(arc).toHaveLength(15);
    for (const move of arc) expect(move.delta[2]).toBeCloseTo(0.03, 9);
    // Held by the Z limit: at most 30 mm/s of Z on a segment that is mostly XY.
    const zShare = 0.03 / arc[3]!.distance;
    expect(arc[3]!.cruiseV * zShare).toBeLessThanOrEqual(30 + 1e-9);
  });

  it('splits E evenly over the chords', () => {
    const { moves } = run(oneLayer(['G1 X10 F6000', 'G3 X0 Y10 I-10 J0 E3.1']));
    const arc = moves.slice(1);
    expect(arc).toHaveLength(31);
    for (const move of arc) expect(move.delta[3]).toBeCloseTo(0.1, 9);
  });

  it('skips the forms the firmware rejects', () => {
    const { sim, moves } = run(oneLayer(['G1 X10 F6000', 'G3 X0 Y10 R10', 'G3 X0 Y10', 'G91', 'G3 X-10 Y10 I-10']));
    expect(moves).toHaveLength(1);
    expect(sim.warnings.map((warning) => warning.code)).toEqual(['arc-rejected', 'arc-rejected', 'arc-rejected']);
  });
});

describe('what stops the head', () => {
  const through = (line: string, machine = U1_MACHINE_BATCH) => run(oneLayer(['G1 X50 F6000', line, 'G1 X100']), machine);

  it('nothing between two collinear moves: full speed at the join', () => {
    const { sim, moves } = run(oneLayer(['G1 X50 F6000', 'G1 X100']));
    expect(moves[0]!.endV).toBeCloseTo(100, 9);
    expect(sim.layers[0]!.stats.time).toBeCloseTo(1.005, 9);
  });

  it.each([
    'M106 S255',
    'M106 P2 S128',
    'M107',
    'M73 P50 R10',
    'G92 E0',
    'M204 S20000',
    'M220 S100',
    'SET_VELOCITY_LIMIT ACCEL=20000',
    'SET_MAX_Z_ACCEL A=500',
    'M104 S200',
    'M140 S60',
    'SET_PRESSURE_ADVANCE ADVANCE=0.03',
    'EXCLUDE_OBJECT_START NAME=part_1',
    'TIMELAPSE_TAKE_FRAME',
    'SET_PRINT_STATS_INFO CURRENT_LAYER=2',
    'SM_PRINT_PREEXTRUDE_FILAMENT INDEX=0',
  ])('%s does not', (line) => {
    // The start block of this file pre-extruded tool 0, so the firmware returns from a repeat at once.
    const text = ['SM_PRINT_PREEXTRUDE_FILAMENT INDEX=0', oneLayer(['G1 X50 F6000', line, 'G1 X100'])].join('\n');
    const { sim, moves } = run(text);
    expect(moves).toHaveLength(2);
    expect(moves[0]!.endV).toBeCloseTo(100, 9);
    expect(sim.layers[0]!.stats.time).toBeCloseTo(1.005, 9);
    expect(sim.warnings).toEqual([]);
  });

  it('M204 changes the acceleration of later moves only, and does not stop the head', () => {
    // The second half brakes at 10000 mm/s^2: 0.01 s over 0.5 mm instead of 0.005 s over 0.25 mm.
    // 0.005 + 99.25/100 + 0.01.
    const { sim, moves } = through('M204 S10000');
    expect(moves[0]!.endV).toBeCloseTo(100, 9);
    expect(moves.map((move) => move.accel)).toEqual([20000, 10000]);
    expect(sim.layers[0]!.stats.time).toBeCloseTo(1.0075, 9);
  });

  it('G4 stops the head and adds its dwell', () => {
    const { sim, moves } = through('G4 P500');
    expect(moves[0]!.endV).toBe(0);
    expect(moves[1]!.startV).toBe(0);
    expect(sim.layers[0]!.stats.time).toBeCloseTo(2 * T_50MM + 0.5, 9);
    expect(sim.layers[0]!.stats.waitTime).toBeCloseTo(0.5, 9);
  });

  it('G4 with no time still stops the head', () => {
    const { sim, moves } = through('G4 P0');
    expect(moves[0]!.endV).toBe(0);
    expect(sim.layers[0]!.stats.time).toBeCloseTo(2 * T_50MM, 9);
  });

  it('M400 stops the head; on a printer the empty queue then costs the restart latency', () => {
    const batch = through('M400');
    expect(batch.moves[0]!.endV).toBe(0);
    expect(batch.sim.layers[0]!.stats.time).toBeCloseTo(2 * T_50MM, 9);
    const printer = through('M400', PRINTER);
    expect(printer.sim.layers[0]!.stats.time).toBeCloseTo(2 * T_50MM + 0.3, 9);
    expect(printer.sim.layers[0]!.stats.waitTime).toBeCloseTo(0.3, 9);
  });

  it('switching pressure advance off flushes step generation: a stop and two flush delays', () => {
    // flush_step_generation leaves min_restart_time one kin_flush_delay (0.02 s, half the
    // pressure advance smooth time of the other extruders) past the last step, and the next
    // move starts one more delay after that.
    const { sim, moves } = through('SET_PRESSURE_ADVANCE ADVANCE=0');
    expect(moves[0]!.endV).toBe(0);
    expect(sim.layers[0]!.stats.time).toBeCloseTo(2 * T_50MM + 0.04, 9);
  });

  it('M109 waits for a cold hotend on a printer and for nothing in batch mode', () => {
    // 25 -> 220 degC at 4 degC/s = 48.75 s, plus the restart latency of the drained queue.
    const printer = through('M109 S220', PRINTER);
    expect(printer.moves[0]!.endV).toBe(0);
    expect(printer.sim.layers[0]!.stats.waitTime).toBeCloseTo(48.75 + 0.3, 9);
    const batch = through('M109 S220');
    expect(batch.moves[0]!.endV).toBeCloseTo(100, 9);
  });

  it('M109 for a hotend the start block already heated does not stop the head', () => {
    const text = ['M109 S220', oneLayer(['G1 X50 F6000', 'M109 S220', 'G1 X100'])].join('\n');
    const { sim, moves } = run(text, PRINTER);
    expect(moves[0]!.endV).toBeCloseTo(100, 9);
    expect(sim.layers[0]!.stats.waitTime).toBe(0);
  });

  it('M84 dwells twice around switching the motors off', () => {
    const { sim } = run(oneLayer(['G1 X50 F6000', 'M84']));
    expect(sim.layers[0]!.stats.time).toBeCloseTo(T_50MM + 0.2, 9);
  });

  it('an unknown command takes no time, does not stop the head, and is reported once per name', () => {
    const { sim, moves } = run(oneLayer(['G1 X50 F6000', 'FROBNICATE A=1', 'M9999', 'FROBNICATE A=2', 'G1 X100', 'M9999']));
    expect(moves[0]!.endV).toBeCloseTo(100, 9);
    expect(sim.layers[0]!.stats.time).toBeCloseTo(1.005, 9);
    expect(sim.warnings.map((warning) => [warning.code, warning.line])).toEqual([
      ['unknown-command', 8],
      ['unknown-command', 9],
    ]);
    expect(sim.warnings[0]!.message).toContain('FROBNICATE');
  });
});

describe('fans', () => {
  it('reports the time-weighted duty of the part fan and the auxiliary fan', () => {
    // The two legs of a corner take the same time (0 -> 100 -> 8 mm/s and 8 -> 100 -> 0 mm/s).
    const { sim, moves } = run(oneLayer(['G1 X50 F6000', 'M106 S255', 'M106 P2 S127.5', 'G1 Y50']));
    expect(duration(moves[0]!)).toBeCloseTo(duration(moves[1]!), 12);
    expect(sim.layers[0]!.stats.partFanDuty).toBeCloseTo(0.5, 9);
    expect(sim.layers[0]!.stats.auxFanDuty).toBeCloseTo(0.25, 9);
  });

  it('M107 switches the part fan off and leaves the auxiliary fan alone', () => {
    const { sim } = run(oneLayer(['M106 S255', 'M106 P2 S255', 'G1 X50 F6000', 'M107', 'G1 Y50']));
    expect(sim.layers[0]!.stats.partFanDuty).toBeCloseTo(0.5, 9);
    expect(sim.layers[0]!.stats.auxFanDuty).toBeCloseTo(1, 9);
  });
});

describe('exposure numbers', () => {
  it('counts Z reversals and acceleration phases', () => {
    // Hop up, travel, hop down, twice: Z goes up, down, up, down = 3 reversals.
    // Each X move accelerates once and brakes once.
    const body = ['G1 Z0.6 F6000', 'G1 X50', 'G1 Z0.2', 'G1 Z0.6', 'G1 X100', 'G1 Z0.2'];
    const { sim } = run(oneLayer(body));
    expect(sim.layers[0]!.stats.zReversals).toBe(3);
    expect(sim.layers[0]!.stats.accelPhases).toBe(4);
  });

  it('counts the hard starts and stops: a large change of speed at a high acceleration', () => {
    const hard = (accel: number, body: string[]): number => run(oneLayer([`SET_VELOCITY_LIMIT ACCEL=${accel}`, ...body])).sim.layers[0]!.stats.hardStarts;
    expect(hard(10_000, ['G1 X100 F18000'])).toBe(2);
    expect(hard(10_000, ['G1 X100 F5400'])).toBe(0);
    expect(hard(5_000, ['G1 X100 F18000'])).toBe(0);
    // One start and one stop, though the slicer cut the line into pieces shorter than either.
    expect(hard(10_000, Array.from({ length: 100 }, (_, i) => `G1 X${i + 1} F18000`))).toBe(2);
  });

  it('spreads time over the velocity and acceleration bins', () => {
    // 100 mm at 100 mm/s, 1000 mm/s^2. Ramps: 0.1 s each, crossing the 25/50/75/100 bins evenly.
    const { sim } = run(oneLayer(['M204 S1000', 'G1 X100 F6000']));
    const stats = sim.layers[0]!.stats;
    expect(sim.bins.velocity.slice(0, 4)).toEqual([25, 50, 75, 100]);
    expect(stats.secondsAtVelocity[0]).toBeCloseTo(0.05, 9);
    expect(stats.secondsAtVelocity[1]).toBeCloseTo(0.05, 9);
    expect(stats.secondsAtVelocity[2]).toBeCloseTo(0.05, 9);
    expect(stats.secondsAtVelocity[3]).toBeCloseTo(0.05 + 0.9, 9);
    expect(stats.secondsAtVelocity.reduce((sum, seconds) => sum + seconds, 0)).toBeCloseTo(1.1, 9);
    // 1000 mm/s^2 is the upper edge of the second acceleration bin.
    expect(sim.bins.accel.slice(0, 2)).toEqual([500, 1000]);
    expect(stats.secondsAtAccel[1]).toBeCloseTo(0.2, 9);
  });
});

describe('tool change (T<n>, _cmd_SWITCH_EXTRUDER)', () => {
  // From (150, 100) the firmware parks toolhead 0 (dock X 35, approached from X 43.5) and picks
  // toolhead 1 (dock X 102.7, latched by moving 10 mm to X 92.7, then 1.5 mm back).
  const text = oneLayer(['G1 X150 Y100 F6000', 'M106 S255', 'T1', 'G1 X160 Y100 F6000']);

  it('replays the dock moves of the firmware at switch_accel', () => {
    const { sim, moves } = run(text);
    const dock = moves.filter((move) => move.feature === 'tool-change');
    expect(dock.map((move) => [move.delta[0], move.delta[1]].map((d) => Math.round(d * 1e6) / 1e6 + 0))).toEqual([
      [-107, 0],
      [0.5, 0],
      [0, 150],
      [0, 77.2],
      [0, 5],
      [-8.5, 0],
      [0, -82.2],
      [68.2, 0],
      [-0.5, 0],
      [0, 77.2],
      [0, 5],
      [-10, 0],
      [1.5, 0],
      [0, -82.2],
    ]);
    for (const move of dock) {
      expect(move.accel).toBe(5000);
      expect(move.line).toBe(9);
    }
    // fast_move_speed 400, slow_move_speed 60, grab_speed 10
    expect(dock[2]!.cruiseV).toBeLessThanOrEqual(400 + 1e-9);
    expect(dock[4]!.cruiseV).toBeCloseTo(60, 9);
    expect(dock[5]!.cruiseV).toBeCloseTo(60, 9);
    expect(dock[11]!.cruiseV).toBeCloseTo(10, 9);
    // The next move of the file starts where the firmware left the head, at the print acceleration.
    const after = moves[moves.length - 1]!;
    expect(after.feature).toBe('travel');
    expect(after.accel).toBe(20000);
    expect(after.delta[0]).toBeCloseTo(160 - 94.2, 9);
    expect(after.delta[1]).toBeCloseTo(100 - 250, 9);
    expect(sim.warnings).toEqual([]);
  });

  it('plans the slow dock moves as the formulas say', () => {
    const { moves } = run(text);
    const dock = moves.filter((move) => move.feature === 'tool-change');
    // Insertion: 5 mm entered at 60 mm/s (the fast approach slows to it), left through a 90 degree
    // corner at 8 mm/s. Braking 60 -> 8 at 5000: 0.3536 mm in 0.0104 s; cruise 4.6464/60 s.
    expect(dock[4]!.startV).toBeCloseTo(60, 9);
    expect(dock[4]!.endV).toBeCloseTo(8, 9);
    expect(duration(dock[4]!)).toBeCloseTo(4.6464 / 60 + 0.0104, 9);
    // Latch: 10 mm at 10 mm/s, entered at 8 mm/s, ending in a reversal (a full stop).
    // 8 -> 10: 0.0036 mm in 0.0004 s; 10 -> 0: 0.01 mm in 0.002 s; cruise 9.9864/10 s.
    expect(dock[11]!.startV).toBeCloseTo(8, 9);
    expect(dock[11]!.endV).toBe(0);
    expect(duration(dock[11]!)).toBeCloseTo(1.00104, 9);
    // Back-off: 1.5 mm at 10 mm/s from rest into a corner at 8 mm/s.
    expect(dock[12]!.startV).toBe(0);
    expect(dock[12]!.endV).toBeCloseTo(8, 9);
    expect(duration(dock[12]!)).toBeCloseTo(0.15104, 9);
  });

  it('times the change and restarts two flush delays late, as flush_step_generation makes the firmware do', () => {
    const { sim, moves } = run(text);
    const stats = sim.layers[0]!.stats;
    const dockTime = moves.filter((move) => move.feature === 'tool-change').reduce((sum, move) => sum + duration(move), 0);
    const fileTime = moves.filter((move) => move.feature !== 'tool-change').reduce((sum, move) => sum + duration(move), 0);
    expect(sim.toolChanges).toHaveLength(1);
    const change = sim.toolChanges[0]!;
    expect(change).toMatchObject({ layer: 0, line: 9, fromTool: 0, toTool: 1, preExtrudeTime: 0, heatWaitTime: 0 });
    expect(change.dockTime).toBeCloseTo(dockTime, 9);
    expect(change.duration).toBeCloseTo(dockTime, 9);
    expect(change.startTime).toBeCloseTo(duration(moves[0]!), 9);
    expect(stats.toolChanges).toBe(1);
    expect(stats.toolChangeTime).toBeCloseTo(dockTime, 9);
    expect(stats.waitTime).toBeCloseTo(0.04, 9);
    expect(stats.time).toBeCloseTo(fileTime + dockTime + 0.04, 9);
    expect(stats.motionTime).toBeCloseTo(fileTime, 9);
  });

  it('switches the part fan off for the change and back on after it', () => {
    const { sim, moves } = run(text);
    const stats = sim.layers[0]!.stats;
    const fanOn = duration(moves[moves.length - 1]!) + 0.04;
    expect(stats.partFanDuty).toBeCloseTo(fanOn / stats.time, 9);
  });

  it('on a printer each wait for the queue to drain adds the restart latency', () => {
    const batch = run(text);
    const printer = run(text, PRINTER);
    // One drain before the change (charged to the layer), one after parking, one after picking.
    // The 0.04 s of flush delays is inside the last of them.
    expect(printer.sim.toolChanges[0]!.dockTime).toBeCloseTo(batch.sim.toolChanges[0]!.dockTime + 0.6, 9);
    expect(printer.sim.layers[0]!.stats.time).toBeCloseTo(batch.sim.layers[0]!.stats.time - 0.04 + 0.9, 9);
  });

  it('selecting the tool that is already active only stops the head', () => {
    const { sim, moves } = run(oneLayer(['G1 X50 F6000', 'T0', 'G1 X100']));
    expect(moves).toHaveLength(2);
    expect(moves[0]!.endV).toBe(0);
    expect(sim.toolChanges).toHaveLength(0);
    expect(sim.layers[0]!.stats.time).toBeCloseTo(2 * T_50MM, 9);
  });

  it('keeps a separate E position per toolhead', () => {
    const { moves } = run(oneLayer(['M82', 'G1 X50 E5 F6000', 'T1', 'G1 X60 Y250 E1', 'T0', 'G1 X70 Y250 E1']));
    const printed = moves.filter((move) => move.feature !== 'tool-change' && move.feature !== 'travel');
    // activate_extruder resets the E origin, so each E1 is 1 mm of filament.
    expect(printed.map((move) => Math.round(move.delta[3] * 1e9) / 1e9)).toEqual([5, 1, 1]);
  });

  it('warns about a tool the machine does not have', () => {
    const { sim } = run(oneLayer(['G1 X50 F6000', 'T7', 'G1 X100']));
    expect(sim.warnings.map((warning) => warning.code)).toEqual(['tool-not-mapped']);
    expect(sim.toolChanges).toHaveLength(0);
  });
});

describe('SM_PRINT_PREEXTRUDE_FILAMENT', () => {
  const body = ['G1 X150 Y100 F6000', 'T1', 'SM_PRINT_PREEXTRUDE_FILAMENT INDEX=1', 'G1 X160 Y100 F6000'];

  it('runs once per tool and is part of the tool change', () => {
    const { sim, moves } = run(oneLayer(body));
    const change = sim.toolChanges[0]!;
    expect(change.preExtrudeTime).toBeGreaterThan(0);
    expect(change.duration).toBeCloseTo(change.dockTime + change.preExtrudeTime, 9);
    expect(change.heatWaitTime).toBe(0);
    // 20 mm at F360, 0.5 mm back, then a 5 s dwell before the wipes.
    const feed = moves.find((move) => move.line === 9 && move.delta[3] > 19)!;
    expect(feed.delta[3]).toBeCloseTo(20, 9);
    expect(feed.cruiseV).toBeCloseTo(6, 9);
    expect(change.preExtrudeTime).toBeGreaterThan(20 / 6 + 5);
    expect(change.preExtrudeTime).toBeLessThan(20 / 6 + 5 + 4);
    for (const move of moves.filter((m) => m.line === 9)) expect(move.feature).toBe('tool-change');
    expect(sim.layers[0]!.stats.toolChangeTime).toBeCloseTo(change.duration, 9);
  });

  it('is skipped the second time, without stopping the head', () => {
    const once = run(oneLayer(body));
    const twice = run(oneLayer([...body, 'G1 X170 Y100', 'SM_PRINT_PREEXTRUDE_FILAMENT INDEX=1', 'G1 X180 Y100']));
    // The moves on either side of the repeat are collinear and join at full speed.
    const before = twice.moves[twice.moves.length - 2]!;
    expect(before.line).toBe(11);
    expect(before.endV).toBeCloseTo(100, 9);
    expect(twice.sim.toolChanges[0]!.duration).toBeCloseTo(once.sim.toolChanges[0]!.duration, 9);
  });

  it('is skipped for a tool the start block already pre-extruded', () => {
    const text = [
      'T1',
      'SM_PRINT_PREEXTRUDE_FILAMENT INDEX=1',
      oneLayer(['G1 X50 F6000', 'T1', 'SM_PRINT_PREEXTRUDE_FILAMENT INDEX=1', 'G1 X100']),
    ].join('\n');
    const { sim, moves } = run(text);
    expect(sim.index.initialTool).toBe(1);
    expect(moves).toHaveLength(2);
    expect(sim.layers[0]!.stats.toolChangeTime).toBe(0);
  });

  it('on a printer waits for the hotend, from the temperature the model says it has', () => {
    // Tool 1 was never heated: 25 -> 220 degC (the firmware's fallback target) at 4 degC/s.
    const cold = run(oneLayer(body), PRINTER);
    expect(cold.sim.toolChanges[0]!.heatWaitTime).toBeCloseTo(48.75, 9);
    // Heated by the start block and kept at temperature: no wait.
    const hot = run(['M104 S220 T1', oneLayer(body)].join('\n'), PRINTER);
    expect(hot.sim.toolChanges[0]!.heatWaitTime).toBe(0);
    expect(cold.sim.toolChanges[0]!.preExtrudeTime - hot.sim.toolChanges[0]!.preExtrudeTime).toBeCloseTo(48.75, 9);
  });

  it('a hotend on standby only has to make up the heat it lost', () => {
    // The start block heats tool 1 to 220; the layer lowers it to 150 and dwells for 10 s. Cooling
    // at 1.5 degC/s takes it to 205 by the end of the dwell, and it goes on cooling through the
    // dock moves. Heating back at 4 degC/s takes 3.75 s plus 0.375 s for every second of those.
    const text = [
      'M104 S220 T1',
      oneLayer(['M104 S150 T1', 'G4 P10000', 'T1', 'SM_PRINT_PREEXTRUDE_FILAMENT INDEX=1 TEMP=220', 'G1 X100 F6000']),
    ].join('\n');
    const { sim } = run(text, PRINTER);
    const change = sim.toolChanges[0]!;
    expect(change.heatWaitTime).toBeGreaterThan(3.75);
    expect(change.heatWaitTime).toBeLessThan(3.75 + 0.375 * 8);
  });
});

describe('firmware commands that move the head', () => {
  it('MOVE_TO_XY_IDLE_POSITION_EXTRUDER goes to the idle position of the toolhead on the carriage', () => {
    // Toolhead 0: X = 35 + (10 - 1.5) - 2 = 41.5, Y = 250. X first, then Y, at the default 200 mm/s.
    const { sim, moves } = run(oneLayer(['G1 X150 Y100 F6000', 'MOVE_TO_XY_IDLE_POSITION_EXTRUDER', 'G1 X50 Y250']));
    expect(moves.slice(1, 3).map((move) => [move.delta[0], move.delta[1], Math.round(move.cruiseV)])).toEqual([
      [-108.5, 0, 200],
      [0, 150, 200],
    ]);
    expect(moves[0]!.endV).toBe(0);
    // The G-code position follows the head.
    expect(moves[3]!.delta[0]).toBeCloseTo(8.5, 9);
    expect(moves[3]!.delta[1]).toBeCloseTo(0, 9);
    expect(sim.warnings).toEqual([]);
  });

  it('takes offsets, SPEED, ACCEL and Z_OFFSET, under the name of any toolhead', () => {
    const line = 'MOVE_TO_XY_IDLE_POSITION_EXTRUDER2 X_OFFSET=3.5 Y_OFFSET=50.5 Z_OFFSET=2 SPEED=100 ACCEL=4000';
    const { sim, moves } = run(oneLayer(['G1 X150 Y100 F6000', line, 'G1 X50 Y300.5']));
    const idle = moves.slice(1, 4);
    expect(idle.map((move) => move.delta.slice(0, 3))).toEqual([
      [0, 0, 2],
      [-105, 0, 0],
      [0, 200.5, 0],
    ]);
    // The lift is held to the Z limits; the rest runs at SPEED and ACCEL.
    expect(idle.map((move) => [Math.round(move.cruiseV), move.accel])).toEqual([
      [30, 500],
      [100, 4000],
      [100, 4000],
    ]);
    expect(moves[4]!.accel).toBe(20000);
    expect(sim.warnings).toEqual([]);
  });

  it('MOVE_TO_DISCARD_FILAMENT_POSITION is the same move with the offsets of the discard chute', () => {
    const { moves } = run(oneLayer(['G1 X150 Y100 F6000', 'MOVE_TO_DISCARD_FILAMENT_POSITION']));
    expect(moves.slice(1).map((move) => move.delta.slice(0, 2))).toEqual([
      [-105, 0],
      [0, 200.5],
    ]);
  });

  it('RESTORE_GCODE_STATE brings back feed rate and modes, not the position, and stops the head', () => {
    const body = ['G1 X50 F6000', 'SAVE_GCODE_STATE NAME=s', 'G91', 'G1 X50 F3000', 'RESTORE_GCODE_STATE NAME=s', 'G1 X150'];
    const { sim, moves } = run(oneLayer(body));
    expect(moves.map((move) => [move.delta[0], Math.round(move.cruiseV)])).toEqual([
      [50, 100],
      [50, 50],
      [50, 100],
    ]);
    // The fork ends the command in toolhead.set_accel, which waits for the queue.
    expect(moves[1]!.endV).toBe(0);
    expect(sim.warnings).toEqual([]);
  });

  it('RESTORE_GCODE_STATE MOVE=1 goes back to the saved point at MOVE_SPEED', () => {
    const body = ['G1 X50 Z1 F6000', 'SAVE_GCODE_STATE NAME=s', 'G1 X100 Y50 Z3', 'RESTORE_GCODE_STATE NAME=s MOVE=1 MOVE_SPEED=200', 'G1 X60'];
    const { sim, moves } = run(oneLayer(body));
    // One move back in X, Y and Z together (XY_FIRST is not set), then on at the saved feed rate.
    expect(moves).toHaveLength(4);
    expect(moves[2]!.delta).toEqual([-50, -50, -2, 0]);
    expect(moves[3]!.delta).toEqual([10, 0, 0, 0]);
    expect(moves[3]!.cruiseV).toBeCloseTo(100, 9);
    // 2 mm of Z in a 70.74 mm move: the Z limit of 30 mm/s would allow 1061 mm/s, so MOVE_SPEED rules.
    expect(moves[2]!.cruiseV).toBeCloseTo(200, 9);
    expect(sim.warnings).toEqual([]);
  });

  it('RESTORE_GCODE_STATE for a name never saved is reported', () => {
    const { sim } = run(oneLayer(['G1 X50 F6000', 'RESTORE_GCODE_STATE NAME=nope']));
    expect(sim.warnings.map((warning) => warning.code)).toEqual(['unknown-state']);
  });
});

describe('end block', () => {
  it('times PRINT_END: retract, lift, park the toolhead, move to the corner, motors off', () => {
    const { sim, moves } = run(oneLayer(['G1 X150 Y100 Z0.2 F6000'], [';TYPE:Custom', 'PRINT_END']));
    const end = moves.filter((move) => move.layer === -1);
    // 2 mm retraction at 35 mm/s, then Z to 200 at F2000 (capped at 30 mm/s).
    expect(end[0]!.delta[3]).toBeCloseTo(-2, 9);
    expect(end[0]!.cruiseV).toBeCloseTo(35, 9);
    expect(end[1]!.delta[2]).toBeCloseTo(199.8, 9);
    expect(end[1]!.cruiseV).toBeCloseTo(30, 9);
    // Seven park moves, then the diagonal to X5 Y5 at F3000.
    expect(end.filter((move) => move.feature === 'tool-change')).toHaveLength(7);
    const corner = end[end.length - 1]!;
    expect(corner.delta[0]).toBeCloseTo(5 - 35, 9);
    expect(corner.delta[1]).toBeCloseTo(5 - 250, 9);
    expect(corner.cruiseV).toBeCloseTo(50, 9);
    expect(sim.end.time).toBeGreaterThan(199.8 / 30);
    expect(sim.end.toolChanges).toBe(0);
    expect(sim.toolChanges).toHaveLength(0);
    expect(sim.total.time).toBeCloseTo(sim.start.time + sim.layers[0]!.stats.time + sim.end.time, 9);
  });
});

describe('start block', () => {
  it('is one modelled wait: nothing in it is planned, only its end state is kept', () => {
    const text = ['G28', 'M109 S220', 'G1 X100 Y100 Z5 F3000', 'BED_MESH_CALIBRATE', 'G91', oneLayer(['G1 X50 Y100 Z5 F6000'])].join('\n');
    // oneLayer starts with G90, so the layer's X50 is absolute: 50 mm back from X100.
    const batch = run(text);
    expect(batch.sim.start.time).toBe(0);
    expect(batch.moves).toHaveLength(1);
    expect(batch.moves[0]!.delta).toEqual([-50, 0, 0, 0]);
    expect(batch.sim.warnings).toEqual([]);
    const printer = run(text, U1_MACHINE);
    expect(printer.sim.start.time).toBe(420);
    expect(printer.sim.start.waitTime).toBe(420);
    expect(printer.sim.layers[0]!.startTime).toBe(420);
    expect(printer.moves[0]!.startTime).toBe(420);
  });
});
