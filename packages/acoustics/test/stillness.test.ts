import { describe, expect, it } from 'vitest';
import { gaussianFrom, seededRandom, StillnessWatch } from '../src/index.js';

const RATE = 60;
const G = 9.81;

/** Browsers round the sensor to this, m/s². */
const rounded = (v: number): number => Math.round(v * 10) / 10;

/** Feeds a watch 60 readings a second of a phone whose pose and handling are given as functions of time. */
function watch(seconds: number, o: { tilt?: (t: number) => number; extra?: (t: number) => number; noise?: number }): StillnessWatch {
  const { tilt = () => 0, extra = () => 0, noise = 0.03 } = o;
  const g = gaussianFrom(seededRandom(4));
  const w = new StillnessWatch();
  for (let i = 0; i < seconds * RATE; i++) {
    const t = i / RATE;
    const a = (tilt(t) * Math.PI) / 180;
    w.push(rounded(G * Math.sin(a) + noise * g()), rounded(noise * g()), rounded(G * Math.cos(a) + noise * g() + extra(t)), t);
  }
  return w;
}

/** A finger on the glass: a knock of 5 m/s² that rings out in a tenth of a second. */
const tapAt = (at: number) => (t: number) => (t >= at && t < at + 0.1 ? 5 * Math.exp(-(t - at) / 0.03) * Math.cos(2 * Math.PI * 15 * (t - at)) : 0);

describe('whether the phone was moved', () => {
  it('stays silent for a phone that lies on a shelf, tapped now and then, wherever the tap falls', () => {
    for (let k = 0; k < 20; k++) {
      const taps = [10, 20, 20.4, 33].map((at) => tapAt(at + k * 0.025));
      expect(watch(40, { extra: (t) => taps.reduce((sum, tap) => sum + tap(t), 0) }).moves).toEqual([]);
    }
  });

  it('notices a phone that was picked up and put back the way it lay', () => {
    const hand = gaussianFrom(seededRandom(9));
    const { moves } = watch(60, { extra: (t) => (t >= 20 && t < 26 ? 1.2 * hand() : 0) });
    expect(moves).toHaveLength(1);
    expect(moves[0]!.atSeconds).toBeGreaterThan(19);
    expect(moves[0]!.atSeconds).toBeLessThan(21);
    expect(moves[0]!.atSeconds + moves[0]!.seconds).toBeGreaterThan(25.5);
    expect(moves[0]!.seconds).toBeLessThan(8);
  });

  it('notices a phone that lies differently afterwards, once, however gently it was turned', () => {
    const { moves } = watch(60, { tilt: (t) => (t < 30 ? 1 : t < 34 ? 1 + 2 * (t - 30) : 9) });
    expect(moves.length).toBeGreaterThan(0);
    for (const m of moves) {
      expect(m.atSeconds).toBeGreaterThan(29);
      expect(m.atSeconds + m.seconds).toBeLessThan(36);
    }
  });

  it('tells how much the phone shakes, so that a shaking table can be named', () => {
    // At the worst place for the rounding: halfway between two steps on every axis.
    for (const tilt of [0, 0.29, 2, 45]) expect(watch(5, { tilt: () => tilt }).shake).toBeLessThan(0.12);
    expect(watch(5, { extra: (t) => 0.5 * Math.sin(2 * Math.PI * 11 * t) }).shake).toBeGreaterThan(0.3);
  });
});
