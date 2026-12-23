import { describe, expect, it } from 'vitest';
import { decodePlan, encodePlan, gaussianFrom, planPlace, planProgress, seededRandom, summariseNight, type LevelTrace, type PlanTimeline } from '../src/index.js';

const HOUR = 3600;
const FRAME = 0.125;

/** Three hours: a print 12 dB above the room for the first two, then the room, with three sounds in it. */
function night(): LevelTrace {
  const g = gaussianFrom(seededRandom(8));
  const levels = Float32Array.from({ length: (3 * HOUR) / FRAME }, (_, i) => (i * FRAME < 2 * HOUR ? -48 : -60) + 0.7 * g());
  const sound = (at: number, seconds: number, db: number): void => void levels.fill(db, at / FRAME, (at + seconds) / FRAME);
  sound(20, 5, -10); // the owner, still in the room
  sound(4000, 0.25, -30); // a clunk
  sound(5000, 8, -35); // something of eight seconds
  sound(9000, 40, -45); // after the print, quieter than either but far above the room
  levels.fill(NaN, 9600 / FRAME, 9900 / FRAME);
  return { frameSeconds: FRAME, levels };
}

const plan: PlanTimeline = {
  totalSeconds: 600 + 2 * HOUR,
  firstLayerSeconds: 600,
  segments: [
    { quiet: false, level: 'normal', start: 600, end: 600 + HOUR, layer: 1 },
    { quiet: true, level: 'night', start: 600 + HOUR, end: 600 + 2 * HOUR, layer: 61 },
  ],
  // 120 layers of a minute; tools change once a layer in the second hour.
  progress: planProgress(Array.from({ length: 120 }, (_, i) => 600 + 60 * i), 600 + 2 * HOUR, Array.from({ length: 60 }, (_, i) => 600 + HOUR + 60 * i + 5)),
};

describe('summariseNight', () => {
  const summary = summariseNight({ ...night(), sync: [{ planSeconds: 600, recordingSeconds: 120 }] }, plan);

  it("gives every minute above the night's own quiet", () => {
    expect(summary.quietDb).toBeCloseTo(-60, 0);
    expect(summary.minutes).toHaveLength(180);
    expect(summary.minutes[30]!.aboveQuietDb).toBeCloseTo(12, 0);
    expect(summary.minutes[145]!.aboveQuietDb).toBeCloseTo(0, 0);
    expect(summary.medianAboveQuietDb).toBeCloseTo(12, 0);
  });

  it('finds the sounds that stood out, loudest first, and not the owner at the start or the steady print', () => {
    expect(summary.moments.map((m) => Math.round(m.at / 100) * 100)).toEqual([5000, 4000, 9000]);
    const [lasting, clunk, late] = summary.moments;
    expect(lasting!.end - lasting!.start).toBeCloseTo(8, 0);
    expect(clunk!.end - clunk!.start).toBeLessThanOrEqual(2);
    expect(late!.end - late!.start).toBeCloseTo(40, -1);
    expect(late!.aboveQuietDb).toBeCloseTo(15, 0);
  });

  it('leaves out the moment in which the phone itself was moved, and says that it did', () => {
    const handled = summariseNight({ ...night(), moves: [{ atSeconds: 5002, seconds: 3 }] });
    expect(handled.moments.map((m) => Math.round(m.at / 100) * 100)).toEqual([4000, 9000]);
    expect(handled.handled).toBe(1);
    expect(summary.handled).toBe(0);
  });

  it('says what the print was doing, no more exactly than one tap allows', () => {
    const [lasting, clunk, late] = summary.moments;
    // 4000 s is layer 65 by the plan, in the quiet hour that begins at 3720 s; two minutes either way.
    expect(clunk!.place!.layers![0]).toBeLessThanOrEqual(65);
    expect(clunk!.place!.layers![1]).toBeGreaterThanOrEqual(65);
    expect(clunk!.place!.layers![1] - clunk!.place!.layers![0]).toBeLessThanOrEqual(5);
    expect(clunk!.place).toMatchObject({ state: 'printing', level: 'night' });
    expect(clunk!.place!.toolChangeEvery).toBeCloseTo(60, 0);
    expect(lasting!.place!.level).toBe('night');
    expect(late!.place!.state).toBe('over');
  });

  it('gives each part of the print its level, leaving out the minutes that could belong to two', () => {
    const parts = Object.fromEntries(summary.parts!.map((p) => [p.name, p]));
    expect(parts['normal']!.aboveQuietDb).toBeCloseTo(12, 0);
    expect(parts['night']!.minutes).toBeLessThan(58);
    expect(parts['night']!.minutes).toBeGreaterThan(48);
    expect(parts['over']!.aboveQuietDb).toBeLessThan(3);
  });

  it('counts what was not heard, and says nothing about the print without a mark', () => {
    expect(summary.missingSeconds).toBe(300);
    expect(summary.minutes[161]!.aboveQuietDb).toBeNaN();
    expect(summariseNight(night(), plan).moments[0]!.place).toBeNull();
  });
});

describe('planProgress', () => {
  it('reads back the layer of any moment to within one, from few enough points for a QR code', () => {
    // Layers that take anything from ten seconds to four minutes, as on a model with a wide base and a thin top.
    const random = seededRandom(4);
    const starts: number[] = [];
    let t = 400;
    for (let i = 0; i < 300; i++) {
      starts.push(t);
      t += i < 40 ? 200 + 40 * random() : i < 200 ? 40 + 10 * random() : 10 + 5 * random();
    }
    const changes = starts.slice(0, 40).map((s) => s + 20);
    const timed: PlanTimeline = { totalSeconds: t + 60, firstLayerSeconds: 400, segments: [{ quiet: true, level: 'night', start: 400, end: t }], progress: planProgress(starts, t, changes) };
    const text = encodePlan(timed);
    expect(text.length).toBeLessThan(450);
    expect(text).toMatch(/^[\w~.,%-]+$/);
    const back = decodePlan(text);
    expect(back.progress!.reduce((n, s) => n + s.toolChanges, 0)).toBe(40);
    starts.forEach((start, i) => {
      const middle = (start + (starts[i + 1] ?? t)) / 2;
      const [low, high] = planPlace(back, middle, 0).layers!;
      expect(low).toBe(high);
      expect(Math.abs(low - (i + 1)), `layer ${i + 1}`).toBeLessThanOrEqual(1);
    });
  });

  it('gives no level when a switch is closer than the clock is good', () => {
    expect(planPlace(plan, 600 + HOUR + 30, 60).level).toBeNull();
    expect(planPlace(plan, 600 + HOUR + 90, 60).level).toBe('night');
    expect(planPlace(plan, 300, 60).state).toBe('heating');
  });
});
