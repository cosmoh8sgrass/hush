import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TRACE_STRIDE, traceLayer, type MotionTrace } from '@u1-hush/sim';
import { hush } from '@u1-hush/core';
import { makeClip } from '../../scripts/clip';
import { longestDelay } from '../pages/tool/answer';
import { decodeClip } from './clip';
import { headAt, motorSound, motorToneAt, moveCount, segmentOf } from './motion';
import { WHOLE_PRINT_ADDS_MINUTES, WHOLE_PRINT_MINUTES } from './SampleReplay';

const file = (path: string): Uint8Array => new Uint8Array(readFileSync(new URL(`../../../../${path}`, import.meta.url)));

/** One move at a steady 200 mm/s for a second, by the given displacement. */
function steady(dx: number, dy: number): MotionTrace {
  return { duration: 1, moves: Float32Array.from([0, 10, 10, 1, dx, dy, 0, 200, 200, 200, 0, 1, 0, 0]) };
}

/** Frequency of the strongest of a few candidate tones. */
function strongest(samples: Float32Array, sampleRate: number, candidates: number[]): number {
  const power = candidates.map((hz) => {
    let re = 0;
    let im = 0;
    samples.forEach((v, i) => {
      re += v * Math.cos((2 * Math.PI * hz * i) / sampleRate);
      im += v * Math.sin((2 * Math.PI * hz * i) / sampleRate);
    });
    return re * re + im * im;
  });
  return candidates[power.indexOf(Math.max(...power))] as number;
}

describe('motion of a planned layer', () => {
  const layer = traceLayer(file('fixtures/corpus/box-1t-pla.gcode'), 60);

  it('puts the head where the next move starts when a move ends, all the way through a real layer', () => {
    const m = layer.moves;
    for (let i = 0; i + 1 < moveCount(layer); i++) {
      const next = (i + 1) * TRACE_STRIDE;
      const head = headAt(layer, (m[next] as number) - 1e-4);
      expect(Math.hypot(head.x - (m[next + 1] as number), head.y - (m[next + 2] as number))).toBeLessThan(0.08);
    }
  });

  it('never shows the head faster than the move it is on', () => {
    for (let t = 0; t < layer.duration; t += 0.013) expect(headAt(layer, t).speed).toBeLessThanOrEqual(500.01);
  });
});

describe('motor sound', () => {
  it('hums at five full steps per mm along an axis, and √2 times higher on a diagonal', () => {
    const candidates = [500, 1000, 1414, 2000, 2828];
    expect(strongest(motorSound(steady(200, 0), 16000), 16000, candidates)).toBe(1000);
    const side = 200 / Math.SQRT2;
    expect(strongest(motorSound(steady(side, side), 16000), 16000, candidates)).toBe(1414);
    expect(motorToneAt(steady(200, 0), 0.5)).toBeCloseTo(1000, 3);
    expect(motorToneAt(steady(side, side), 0.5)).toBeCloseTo(1414.2, 0);
  });

  it('stays below full scale and is silent while the head waits', () => {
    const move = steady(200, 0);
    const samples = motorSound({ ...move, duration: 2 }, 8000);
    expect(Math.max(...samples.map(Math.abs))).toBeLessThanOrEqual(0.75);
    expect(samples.slice(8001).every((v) => v === 0)).toBe(true);
  });
});

describe('the clip on the start page', () => {
  const stored = new Uint8Array(file('apps/web/public/samples/clip.bin'));

  it('is what the engine makes of the four-colour sample today', () => {
    expect(Buffer.compare(stored, makeClip(file('fixtures/corpus/quad-4t-pla.gcode')))).toBe(0);
  });

  it('is captioned with what Night costs over the whole print', () => {
    const { report } = hush(file('fixtures/corpus/quad-4t-pla.gcode'), { level: 'night' });
    expect(Math.round(report.before.time / 60)).toBe(WHOLE_PRINT_MINUTES);
    expect(Math.round(report.timeAddedSeconds / 60)).toBe(WHOLE_PRINT_ADDS_MINUTES.least);
    expect(Math.round(longestDelay(report)! / 60)).toBe(WHOLE_PRINT_ADDS_MINUTES.most);
  });

  it('follows the same path both ways, slower at Night, tool change included', () => {
    const { before, after } = decodeClip(stored.buffer as ArrayBuffer);
    expect(moveCount(after)).toBe(moveCount(before));
    let top = [0, 0];
    let docked = false;
    for (let i = 0; i < moveCount(before); i++) {
      const a = segmentOf(before, i);
      const b = segmentOf(after, i);
      expect([b.x0, b.y0, b.x1, b.y1]).toEqual([a.x0, a.y0, a.x1, a.y1]);
      top = [Math.max(top[0] as number, a.speed), Math.max(top[1] as number, b.speed)];
      docked ||= a.y1 > 330;
    }
    expect(top[0]).toBeGreaterThan(450);
    expect(top[1]).toBeLessThanOrEqual(200.01);
    expect(docked).toBe(true);
    expect(after.duration).toBeGreaterThan(before.duration);
  });
});
