import { describe, expect, it } from 'vitest';
import { EXPOSURE_BINS, MoveStats, U1_MACHINE, mergeStats } from '../src/index.js';
import type { MotionStats } from '../src/index.js';
import { oneLayer, run } from './helpers.js';

function stats(part: Partial<MotionStats>): MotionStats {
  return {
    time: 0,
    motionTime: 0,
    printTime: 0,
    travelTime: 0,
    toolChangeTime: 0,
    waitTime: 0,
    toolChanges: 0,
    distance: 0,
    travelDistance: 0,
    peakVelocity: 0,
    peakAccel: 0,
    secondsAtVelocity: [0, 0, 0],
    secondsAtAccel: [0, 0],
    accelPhases: 0,
    hardStarts: 0,
    zReversals: 0,
    zPeakAccel: 0,
    zPeakVelocity: 0,
    partFanDuty: 0,
    auxFanDuty: 0,
    secondsByFeature: {},
    hardStartsByFeature: {},
    ...part,
  };
}

describe('mergeStats', () => {
  const a = stats({
    time: 10,
    motionTime: 7,
    printTime: 5,
    travelTime: 2,
    toolChangeTime: 2,
    waitTime: 1,
    toolChanges: 1,
    distance: 100,
    travelDistance: 30,
    peakVelocity: 200,
    peakAccel: 5000,
    secondsAtVelocity: [1, 2, 4],
    secondsAtAccel: [0.5, 0.25],
    accelPhases: 8,
    hardStarts: 5,
    zReversals: 2,
    zPeakAccel: 500,
    zPeakVelocity: 12,
    partFanDuty: 1,
    auxFanDuty: 0.2,
    secondsByFeature: { 'outer-wall': 3, infill: 2, travel: 2 },
    hardStartsByFeature: { infill: 4, 'tool-change': 1 },
  });
  const b = stats({
    time: 30,
    motionTime: 30,
    printTime: 24,
    travelTime: 6,
    distance: 900,
    travelDistance: 200,
    peakVelocity: 350,
    peakAccel: 3000,
    secondsAtVelocity: [3, 10, 17],
    secondsAtAccel: [1, 2],
    accelPhases: 40,
    hardStarts: 1,
    zReversals: 5,
    zPeakAccel: 300,
    zPeakVelocity: 30,
    partFanDuty: 0.2,
    auxFanDuty: 0,
    secondsByFeature: { infill: 20, bridge: 4, travel: 6 },
    hardStartsByFeature: { infill: 1 },
  });

  it('adds totals, keeps peaks, and weights fan duty by time', () => {
    const merged = mergeStats([a, b]);
    expect(merged).toMatchObject({
      time: 40,
      motionTime: 37,
      printTime: 29,
      travelTime: 8,
      toolChangeTime: 2,
      waitTime: 1,
      toolChanges: 1,
      distance: 1000,
      travelDistance: 230,
      peakVelocity: 350,
      peakAccel: 5000,
      secondsAtVelocity: [4, 12, 21],
      secondsAtAccel: [1.5, 2.25],
      accelPhases: 48,
      hardStarts: 6,
      zReversals: 7,
      zPeakAccel: 500,
      zPeakVelocity: 30,
      secondsByFeature: { 'outer-wall': 3, infill: 22, bridge: 4, travel: 8 },
      hardStartsByFeature: { infill: 5, 'tool-change': 1 },
    });
    // (1 * 10 + 0.2 * 30) / 40 and (0.2 * 10) / 40
    expect(merged.partFanDuty).toBeCloseTo(0.4, 12);
    expect(merged.auxFanDuty).toBeCloseTo(0.05, 12);
  });

  it('leaves its inputs alone', () => {
    const before = JSON.stringify([a, b]);
    mergeStats([a, b]);
    expect(JSON.stringify([a, b])).toBe(before);
  });

  it('of nothing is all zeros', () => {
    const merged = mergeStats([]);
    expect(merged.time).toBe(0);
    expect(merged.partFanDuty).toBe(0);
    expect(merged.secondsAtVelocity).toEqual([]);
    expect(merged.secondsByFeature).toEqual({});
    expect(merged.hardStartsByFeature).toEqual({});
  });

  it('of one block is that block', () => {
    expect(mergeStats([a])).toEqual(a);
  });
});

describe('the stat blocks of a simulation', () => {
  const body = ['M106 S128', ';TYPE:Outer wall', 'G1 X100 E3 F6000', 'G1 Z1 F600', 'T1', ';TYPE:Sparse infill', 'G1 X50 Y50 E3 F9000', 'G4 P250'];
  const { sim, moves } = run(
    [
      oneLayer(body).trimEnd(),
      ';LAYER_CHANGE',
      ';Z:0.4',
      ';HEIGHT:0.2',
      'G1 X80 Y80 E2',
      ';TYPE:Custom',
      'PRINT_END',
      '',
    ].join('\n'),
    U1_MACHINE,
  );

  it('total is the merge of start, layers and end', () => {
    expect(sim.layers).toHaveLength(2);
    expect(sim.total).toEqual(mergeStats([sim.start, ...sim.layers.map((layer) => layer.stats), sim.end]));
    expect(sim.bins).toBe(EXPOSURE_BINS);
  });

  it('layers start where the one before ends', () => {
    expect(sim.layers[0]!.startTime).toBe(sim.start.time);
    expect(sim.layers[1]!.startTime).toBeCloseTo(sim.start.time + sim.layers[0]!.stats.time, 9);
  });

  it('every block accounts for all of its time', () => {
    for (const block of [sim.start, ...sim.layers.map((layer) => layer.stats), sim.end, sim.total]) {
      expect(block.printTime + block.travelTime).toBeCloseTo(block.motionTime, 9);
      expect(block.motionTime + block.toolChangeTime + block.waitTime).toBeCloseTo(block.time, 9);
      const byFeature = Object.values(block.secondsByFeature).reduce((sum, seconds) => sum + seconds, 0);
      expect(byFeature).toBeCloseTo(block.motionTime, 9);
      expect(Object.values(block.hardStartsByFeature).reduce((sum, count) => sum + count, 0)).toBe(block.hardStarts);
      expect(block.secondsAtVelocity).toHaveLength(EXPOSURE_BINS.velocity.length);
      expect(block.secondsAtAccel).toHaveLength(EXPOSURE_BINS.accel.length);
      expect(block.partFanDuty).toBeGreaterThanOrEqual(0);
      expect(block.partFanDuty).toBeLessThanOrEqual(1);
    }
    expect(sim.total.toolChanges).toBe(1);
    expect(sim.total.zReversals).toBe(0);
    expect(sim.total.zPeakVelocity).toBeCloseTo(30, 9);
  });

  it('tells the moves of the file from those of the firmware routines', () => {
    const dock = moves.filter((move) => move.origin === 'tool-change');
    expect(dock.length).toBeGreaterThan(0);
    expect(dock.every((move) => move.feature === 'tool-change' && move.layer === 0)).toBe(true);
    const end = moves.filter((move) => move.origin === 'print-end');
    expect(end.length).toBeGreaterThan(0);
    expect(end.every((move) => move.layer === -1)).toBe(true);
    expect(moves.filter((move) => move.origin === 'file').every((move) => move.feature !== 'tool-change')).toBe(true);
  });

  it('MoveStats over the moves of each layer has that layer\'s peaks, distance and motion time', () => {
    const counted = new MoveStats(sim.layers.length);
    for (const move of moves) if (move.layer >= 0) counted.add(move, move.layer);
    sim.layers.forEach((layer, i) => {
      const own = counted.finish(i);
      expect(own.peakVelocity).toBeCloseTo(layer.stats.peakVelocity, 9);
      expect(own.peakAccel).toBeCloseTo(layer.stats.peakAccel, 9);
      expect(own.zPeakVelocity).toBeCloseTo(layer.stats.zPeakVelocity, 9);
      expect(own.distance).toBeCloseTo(layer.stats.distance, 9);
      expect(own.motionTime).toBeCloseTo(layer.stats.motionTime, 9);
      expect(own.partFanDuty).toBeGreaterThan(0);
    });
  });
});
