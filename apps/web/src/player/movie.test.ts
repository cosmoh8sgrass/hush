import { readFileSync } from 'node:fs';
import { hush } from '@u1-hush/core';
import { TRACE_STRIDE, traceLayer, type MotionTrace } from '@u1-hush/sim';
import { describe, expect, it } from 'vitest';
import type { TracePair } from './clip';
import { headAt, moveCount } from './motion';
import { endingOf, videoType } from './recording';
import { HOLD_SECONDS, isWhole, LONGEST, stretchOf } from './stretch';

/** `count` moves of `seconds` each. */
function moves(count: number, seconds: number): MotionTrace {
  const flat = new Float32Array(count * TRACE_STRIDE);
  for (let i = 0; i < count; i++) flat.set([i * seconds, i, 0, 0, 1, 0, 0, 1, 1, 1, 0, seconds, 0, 0], i * TRACE_STRIDE);
  return { duration: count * seconds, moves: flat };
}

describe('the seconds of a layer that go into a video', () => {
  const box = new Uint8Array(readFileSync(new URL('../../../../fixtures/corpus/box-1t-pla.gcode', import.meta.url)));
  const quiet = hush(box, { level: 'night', startAt: 0, utcOffsetMinutes: 0 }).output;
  const layer: TracePair = { before: traceLayer(box, 5), after: traceLayer(quiet, 5) };

  it('are the same moves on both sides, wherever the replay of a real layer stands', () => {
    expect(layer.after.duration).toBeGreaterThan(LONGEST);
    for (const at of [0, 1, 0.4 * layer.before.duration, layer.before.duration]) {
      const { from, to, seconds, rounds } = stretchOf(layer, at);
      for (const t of [from, to]) {
        const [a, b] = [headAt(layer.before, t.before), headAt(layer.after, t.after)];
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(0.1);
      }
      expect(to.after - from.after).toBeLessThanOrEqual(LONGEST);
      expect(to.after - from.after).toBeGreaterThan(LONGEST - 2);
      expect(seconds).toBeCloseTo(to.after - from.after + HOLD_SECONDS, 6);
      expect(rounds).toBe(1);
    }
  });

  it('begin where the sliced side stands, and earlier when little is left', () => {
    const pair = { before: moves(100, 0.5), after: moves(100, 1) };
    expect(stretchOf(pair, 10)).toMatchObject({ from: { before: 10, after: 20 }, to: { before: 16, after: 32 } });
    expect(stretchOf(pair, 48)).toMatchObject({ from: { before: 44, after: 88 }, to: { before: 50, after: 100 } });
    // A replay that has not been started shows the finished layer.
    expect(stretchOf(pair, 100).from).toEqual({ before: 0, after: 0 });
  });

  it('are shown again when the layer is short', () => {
    const short = { before: moves(4, 0.5), after: moves(4, 1) };
    expect(isWhole(short, stretchOf(short, 0))).toBe(true);
    expect(isWhole(layer, stretchOf(layer, 0))).toBe(false);
    expect(stretchOf(short, 0)).toEqual({ from: { before: 0, after: 0 }, to: { before: 2, after: 4 }, seconds: 5.5, rounds: 2 });
  });

  it('end in time inside a move that takes longer than the whole video', () => {
    expect(stretchOf({ before: moves(2, 30), after: moves(2, 40) }, 0)).toMatchObject({ from: { before: 0, after: 0 }, to: { before: 12, after: 12 } });
  });

  it('start at the beginning where the two sides have other moves', () => {
    const found = stretchOf({ before: moves(100, 0.5), after: moves(101, 1) }, 10);
    expect(found).toMatchObject({ from: { before: 0, after: 0 }, to: { before: 12, after: 12 } });
    expect(moveCount(layer.before)).toBe(moveCount(layer.after));
  });
});

describe('the kind of video', () => {
  const firefox = (type: string): boolean => /^video\/webm(;codecs=vp[89](,opus)?)?$/.test(type);

  it('is an mp4 every phone plays, where the browser has the codecs', () => {
    expect(videoType(true, () => true)).toBe('video/mp4;codecs=avc1.64001f,mp4a.40.2');
    expect(videoType(false, () => true)).toBe('video/mp4;codecs=avc1.64001f');
  });

  it('is webm in Firefox, and nothing where there is nothing', () => {
    expect(videoType(true, firefox)).toBe('video/webm;codecs=vp9,opus');
    expect(videoType(false, (type) => firefox(type) && !type.includes('vp9'))).toBe('video/webm;codecs=vp8');
    expect(videoType(true, () => false)).toBeNull();
    expect([endingOf('video/mp4;codecs=avc1'), endingOf('video/webm;codecs=vp8')]).toEqual(['mp4', 'webm']);
  });
});
