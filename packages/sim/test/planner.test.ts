/**
 * The planner against values worked out by hand from the formulas of klippy/toolhead.py.
 * Limits (test/helpers.ts): max_accel 1000, accel_to_decel 500, square corner velocity 5,
 * Z 30 mm/s and 500 mm/s^2, extrude-only 100 mm/s and 5000 mm/s^2.
 */
import { describe, expect, it } from 'vitest';
import { plan } from './helpers.js';

describe('a single move', () => {
  it('long: a full trapezoid', () => {
    // 100 mm at 100 mm/s, a = 1000. Each ramp: 100/1000 = 0.1 s over 100^2/2000 = 5 mm.
    // Cruise: 90 mm / 100 = 0.9 s.
    const [move] = plan((th) => th.move(100, 0, 0, 0, 100));
    expect(move).toBeDefined();
    expect(move!.startV).toBe(0);
    expect(move!.cruiseV).toBeCloseTo(100, 9);
    expect(move!.endV).toBe(0);
    expect(move!.accelT).toBeCloseTo(0.1, 9);
    expect(move!.cruiseT).toBeCloseTo(0.9, 9);
    expect(move!.decelT).toBeCloseTo(0.1, 9);
  });

  it('short, with accel_to_decel equal to accel: a triangle', () => {
    // 2 mm, a = 1000, accel_to_decel = 1000. peak v^2 = (0 + 2*2*1000)/2 = 2000 -> 44.7214 mm/s.
    // Each ramp covers 1 mm in 44.7214/1000 s; nothing is left to cruise.
    const [move] = plan((th) => th.move(2, 0, 0, 0, 100), { minCruiseRatio: 0 });
    expect(move!.cruiseV).toBeCloseTo(Math.sqrt(2000), 9);
    expect(move!.accelT).toBeCloseTo(Math.sqrt(2000) / 1000, 9);
    expect(move!.cruiseT).toBeCloseTo(0, 9);
    expect(move!.decelT).toBeCloseTo(Math.sqrt(2000) / 1000, 9);
    expect(move!.time).toBeCloseTo(0.0894427191, 9);
  });

  it('short, with the default accel_to_decel: the peak drops and half the move cruises', () => {
    // accel_to_decel = 500: peak v^2 = (0 + 2*2*500)/2 = 1000 -> 31.6228 mm/s. The ramps still
    // run at 1000: 0.5 mm each in 0.0316228 s, and the 1 mm between them takes 1/31.6228 s.
    const [move] = plan((th) => th.move(2, 0, 0, 0, 100));
    const peak = Math.sqrt(1000);
    expect(move!.cruiseV).toBeCloseTo(peak, 9);
    expect(move!.accel).toBe(1000);
    expect(move!.accelT).toBeCloseTo(peak / 1000, 9);
    expect(move!.cruiseT).toBeCloseTo(1 / peak, 9);
    expect(move!.decelT).toBeCloseTo(peak / 1000, 9);
    expect(move!.time).toBeCloseTo(0.0948683298, 9);
  });

  it('ACCEL_TO_DECEL lowers the peak speed of a medium move', () => {
    // 12 mm at 100 mm/s, a = 1000.
    // accel_to_decel 1000: v^2 = min(100^2, 12000) -> 100 mm/s; 0.1 + 2/100 + 0.1 = 0.22 s.
    // accel_to_decel  500: v^2 = min(100^2, 6000) -> 77.4597 mm/s; ramps of 3 mm in 0.0774597 s
    // each, 6 mm of cruise in 0.0774597 s -> 0.2323790 s.
    const [fast] = plan((th) => th.move(12, 0, 0, 0, 100), { minCruiseRatio: 0 });
    const [smooth] = plan((th) => th.move(12, 0, 0, 0, 100), { minCruiseRatio: 0.5 });
    expect(fast!.cruiseV).toBeCloseTo(100, 9);
    expect(fast!.time).toBeCloseTo(0.22, 9);
    expect(smooth!.cruiseV).toBeCloseTo(Math.sqrt(6000), 9);
    expect(smooth!.time).toBeCloseTo(3 * Math.sqrt(6000) / 1000, 9);
  });

  it('is capped at max_velocity', () => {
    // Asked for 1000 mm/s with max_velocity 300: ramps 0.3 s over 45 mm each, cruise 210/300 s.
    const [move] = plan((th) => th.move(300, 0, 0, 0, 1000));
    expect(move!.cruiseV).toBeCloseTo(300, 9);
    expect(move!.time).toBeCloseTo(0.3 + 0.7 + 0.3, 9);
  });
});

describe('junctions', () => {
  it('a 90 degree corner is taken at the square corner velocity', () => {
    // junction_deviation = 5^2 (sqrt2 - 1) / 1000; at 90 degrees R = sin45/(1 - sin45) = 1/(sqrt2 - 1),
    // so v^2 = R * jd * a = 25. First move: accel 0.1 s (5 mm), decel from 100 to 5 over
    // (10000 - 25)/2000 = 4.9875 mm in 4.9875/52.5 = 0.095 s, cruise 40.0125 mm in 0.400125 s.
    const moves = plan((th) => {
      th.move(50, 0, 0, 0, 100);
      th.move(50, 50, 0, 0, 100);
    });
    expect(moves).toHaveLength(2);
    expect(moves[0]!.endV).toBeCloseTo(5, 9);
    expect(moves[1]!.startV).toBeCloseTo(5, 9);
    expect(moves[0]!.accelT).toBeCloseTo(0.1, 9);
    expect(moves[0]!.cruiseT).toBeCloseTo(0.400125, 9);
    expect(moves[0]!.decelT).toBeCloseTo(0.095, 9);
    expect(moves[1]!.time).toBeCloseTo(0.595125, 9);
  });

  it('a collinear pair runs through at full speed', () => {
    // Two 50 mm halves of the 100 mm move above: 1.1 s in total, 100 mm/s at the join.
    const moves = plan((th) => {
      th.move(50, 0, 0, 0, 100);
      th.move(100, 0, 0, 0, 100);
    });
    expect(moves[0]!.endV).toBeCloseTo(100, 9);
    expect(moves[1]!.startV).toBeCloseTo(100, 9);
    expect(moves[0]!.time).toBeCloseTo(0.55, 9);
    expect(moves[1]!.time).toBeCloseTo(0.55, 9);
    expect(moves[1]!.accelT).toBeCloseTo(0, 12);
  });

  it('a short segment after a shallow corner is held by the centripetal limit', () => {
    // 10 degree turn into a 0.2 mm segment that carries on into a long move. Junction deviation
    // alone would allow v^2 = R * jd * a with R = sin85/(1 - sin85), about 52 mm/s; the rule that
    // the corner arc may not reach past mid-segment gives
    // v^2 = 0.5 * 0.2 * tan85 * 1000 = 1143.005 -> 33.808 mm/s.
    const turn = (10 * Math.PI) / 180;
    const dx = Math.cos(turn);
    const dy = Math.sin(turn);
    const moves = plan((th) => {
      th.move(50, 0, 0, 0, 100);
      th.move(50 + 0.2 * dx, 0.2 * dy, 0, 0, 100);
      th.move(50 + 50 * dx, 50 * dy, 0, 0, 100);
    });
    const expected = Math.sqrt(0.5 * 0.2 * Math.tan((85 * Math.PI) / 180) * 1000);
    expect(expected).toBeCloseTo(33.808, 3);
    expect(moves[0]!.endV).toBeCloseTo(expected, 6);
    // The short segment can gain 2 * 0.2 * 1000 = 400 in v^2 before the long move takes over.
    expect(moves[1]!.endV).toBeCloseTo(Math.sqrt(expected * expected + 400), 6);
  });

  it('the last move of a queue must be able to stop', () => {
    // The same corner with nothing after the 0.2 mm segment: it has to stop within its own
    // length, so it may start no faster than sqrt(2 * 0.2 * 1000) = 20 mm/s.
    const turn = (10 * Math.PI) / 180;
    const moves = plan((th) => {
      th.move(50, 0, 0, 0, 100);
      th.move(50 + 0.2 * Math.cos(turn), 0.2 * Math.sin(turn), 0, 0, 100);
    });
    expect(moves[0]!.endV).toBeCloseTo(20, 9);
    expect(moves[1]!.endV).toBe(0);
  });

  it('a change of extrusion rate is held by the instantaneous corner velocity', () => {
    // Collinear, but the first half extrudes 0.05 mm per mm and the second nothing:
    // v = instantaneous_corner_velocity / 0.05 = 20 mm/s at the join.
    // First move: accel 0.1 s, decel 100 -> 20 over 4.8 mm in 0.08 s, cruise 40.2 mm in 0.402 s.
    const moves = plan((th) => {
      th.move(50, 0, 0, 2.5, 100);
      th.move(100, 0, 0, 2.5, 100);
    });
    expect(moves[0]!.endV).toBeCloseTo(20, 9);
    expect(moves[0]!.time).toBeCloseTo(0.1 + 0.402 + 0.08, 9);
    expect(moves[1]!.time).toBeCloseTo(0.08 + 0.402 + 0.1, 9);
  });

  it('the head stops between a travel and an extrude-only move', () => {
    const moves = plan((th) => {
      th.move(50, 0, 0, 0, 100);
      th.move(50, 0, 0, -1, 30);
      th.move(100, 0, 0, -1, 100);
    });
    expect(moves[0]!.endV).toBe(0);
    expect(moves[1]!.startV).toBe(0);
    expect(moves[1]!.endV).toBe(0);
    expect(moves[2]!.startV).toBe(0);
  });

  it('an XY move joins a Z move at the corner speed of the slower axis', () => {
    // Perpendicular, so R = 1/(sqrt2 - 1) again, but the Z move runs at 500 mm/s^2:
    // v^2 = R * jd * 500 = 12.5 -> 3.5355 mm/s.
    const moves = plan((th) => {
      th.move(50, 0, 0, 0, 100);
      th.move(50, 0, 5, 0, 100);
    });
    expect(moves[0]!.endV).toBeCloseTo(Math.sqrt(12.5), 9);
  });

  it('the fork\'s Z junction limit stops the head when it is switched on with DV 0', () => {
    const moves = plan((th) => {
      th.zJunctionDv = 0;
      th.zJunctionDvEnable = true;
      th.move(50, 0, 0, 0, 100);
      th.move(50, 0, 5, 0, 100);
    });
    expect(moves[0]!.endV).toBe(0);
  });
});

describe('axis limits', () => {
  it('a Z move is held to max_z_velocity and max_z_accel', () => {
    // 10 mm asked at 100 mm/s: 30 mm/s and 500 mm/s^2. Ramps 0.06 s over 0.9 mm, cruise 8.2/30 s.
    const [move] = plan((th) => th.move(0, 0, 10, 0, 100));
    expect(move!.cruiseV).toBeCloseTo(30, 9);
    expect(move!.accel).toBe(500);
    expect(move!.time).toBeCloseTo(0.06 + 8.2 / 30 + 0.06, 9);
  });

  it('a diagonal move with Z is scaled so its Z part keeps the limits', () => {
    // (30, 0, 40): 50 mm, of which 4/5 is Z. Speed 30 * 5/4 = 37.5, accel 500 * 5/4 = 625.
    // Ramps 0.06 s over 1.125 mm, cruise 47.75/37.5 s.
    const [move] = plan((th) => th.move(30, 0, 40, 0, 100));
    expect(move!.cruiseV).toBeCloseTo(37.5, 9);
    expect(move!.accel).toBeCloseTo(625, 9);
    expect(move!.time).toBeCloseTo(0.06 + 47.75 / 37.5 + 0.06, 9);
  });

  it('an extrude-only move uses the extruder limits', () => {
    // 5 mm at 30 mm/s, a = 5000: ramps 0.006 s over 0.09 mm, cruise 4.82/30 s.
    const [move] = plan((th) => th.move(0, 0, 0, 5, 30));
    expect(move!.cruiseV).toBeCloseTo(30, 9);
    expect(move!.accel).toBe(5000);
    expect(move!.time).toBeCloseTo(0.006 + 4.82 / 30 + 0.006, 9);
  });

  it('an extrude-only move is capped at max_extrude_only_velocity, not at max_velocity', () => {
    // 50 mm asked at 200 mm/s: 100 mm/s. Ramps 0.02 s over 1 mm, cruise 48/100 s.
    const [capped] = plan((th) => th.move(0, 0, 0, 50, 200));
    expect(capped!.cruiseV).toBeCloseTo(100, 9);
    expect(capped!.time).toBeCloseTo(0.52, 9);
    const [free] = plan((th) => th.move(0, 0, 0, 50, 80), { maxVelocity: 50 });
    expect(free!.cruiseV).toBeCloseTo(80, 9);
  });

  it('a short retraction peaks at the speed accel_to_decel allows', () => {
    // Move.__init__ sets smooth_delta_v2 from the toolhead's accel_to_decel even for an
    // extrude-only move. 0.8 mm with accel_to_decel 250: v^2 = (2 * 0.8 * 250)/2 = 200 -> 14.142 mm/s,
    // however fast the retraction was asked for. Ramps at 5000: 0.02 mm each.
    const [move] = plan((th) => th.move(0, 0, 0, -0.8, 60), { maxAccel: 500 });
    const peak = Math.sqrt(200);
    expect(move!.cruiseV).toBeCloseTo(peak, 9);
    expect(move!.time).toBeCloseTo(2 * (peak / 5000) + 0.76 / peak, 9);
  });
});

describe('look-ahead', () => {
  it('plans many small segments exactly like the one move they add up to', () => {
    // 1000 collinear 0.5 mm segments = one 500 mm move: 0.1 + 490/100 + 0.1 s.
    let early = 0;
    const moves = plan((th, done) => {
      for (let i = 1; i <= 1000; i++) th.move(i * 0.5, 0, 0, 0, 100);
      early = done.length;
    });
    expect(moves).toHaveLength(1000);
    // Lazy flushes (first after 2 s of queued motion, then every 0.25 s) had handed over most of
    // the queue before the final stop, keeping back the moves a later one could still change.
    expect(early).toBeGreaterThan(800);
    expect(early).toBeLessThan(1000);
    const total = moves.reduce((sum, move) => sum + move.time, 0);
    expect(total).toBeCloseTo(5.1, 9);
    expect(Math.max(...moves.map((move) => move.cruiseV))).toBeCloseTo(100, 9);
    expect(moves[500]!.accelT).toBeCloseTo(0, 12);
    expect(moves[500]!.decelT).toBeCloseTo(0, 12);
  });

  it('a limit change applies to moves queued after it only', () => {
    const moves = plan((th) => {
      th.move(50, 0, 0, 0, 100);
      th.maxAccel = 4000;
      th.calcJunctionDeviation();
      th.move(100, 0, 0, 0, 100);
    });
    expect(moves[0]!.accel).toBe(1000);
    expect(moves[1]!.accel).toBe(4000);
    // The second move brakes from 100 at 4000: 0.025 s.
    expect(moves[1]!.decelT).toBeCloseTo(0.025, 9);
  });

  it('get_last_move_time and wait_moves both plan to a stop', () => {
    const moves = plan((th) => {
      th.move(50, 0, 0, 0, 100);
      th.getLastMoveTime();
      th.move(100, 0, 0, 0, 100);
      th.flushLookahead();
      th.move(150, 0, 0, 0, 100);
    });
    expect(moves.map((move) => move.endV)).toEqual([0, 0, 0]);
  });
});
