/**
 * A session remembers what it has simulated. These tests ask the same file many questions in a
 * row, on real prints with the real simulator, and hold every answer against a fresh `hush` run.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { indexGcode, mergeStats, simulate } from '@u1-hush/sim';
import { describe, expect, it } from 'vitest';
import { HushSession, hush } from '../src/hush.js';
import { QUIET_ORDER, ownLimits } from '../src/levels.js';
import { previewPlan } from '../src/preview.js';
import type { PrintTimes } from '../src/preview.js';
import type { HushDeps, HushOptions } from '../src/types.js';

const CORPUS = fileURLToPath(new URL('../../../fixtures/corpus/', import.meta.url));
const read = (name: string): Uint8Array => new Uint8Array(readFileSync(CORPUS + name));
const NOON = Date.UTC(2026, 11, 22, 12, 0);
const base = { startAt: NOON, utcOffsetMinutes: 0 } as const;

/** In an order that mixes answers the session has with ones it must work out. */
const QUESTIONS: HushOptions[] = [
  { ...base, level: 'night' },
  { ...base, level: 'night', quietHours: [{ start: '12:15', end: '12:40' }] },
  // The whole print again, under a header that is longer than the one it was simulated with.
  { ...base, level: 'night', protectSurface: false, quietHours: [{ start: '08:00', end: '23:00' }] },
  { ...base, level: 'night' },
  { ...base, level: 'silent', finishBy: NOON + 75 * 60_000 },
  { ...base, level: 'silent', finishBy: NOON + 20 * 60_000, quietHours: [{ start: '12:05', end: '13:00' }] },
  { ...base, level: 'night', lightOff: true },
  { ...base, level: 'silent', addAtMost: 240 },
  { ...base, level: 'night', marginMinutes: 2, quietHours: [{ start: '12:05', end: '12:12', level: 'silent' }, { start: '12:12', end: '13:00' }] },
  { ...base, level: ownLimits('silent', { travelSpeed: 220, accel: 1800 }), quietHours: [{ start: '12:10', end: '13:00' }], lightOff: true },
  { ...base, level: 'evening', protectSurface: true },
  { ...base, level: 'night', limitAuxFan: false },
  { ...base, level: 'night', abTest: true },
  { ...base, level: 'evening', quietHours: [{ start: '03:00', end: '04:00' }] },
];

describe.each(['box-1t-pla.gcode', 'quad-4t-pla.gcode'])('a session on %s', (name) => {
  const bytes = read(name);

  it('answers every question as a fresh run does', { timeout: 120_000 }, () => {
    const session = new HushSession(bytes);
    for (const question of QUESTIONS) {
      session.quietTimes(question.level, question);
      const fresh = hush(bytes, question);
      const again = session.run(question);
      expect(Buffer.compare(again.output, fresh.output), JSON.stringify(question)).toBe(0);
      expect(again.report).toEqual(fresh.report);
      expect(again.after).toEqual(fresh.after);
    }
  });

  it('simulates nothing for the whole print at a level it has seen, and once for new hours', () => {
    let runs = 0;
    const counting: HushDeps = {
      indexGcode,
      mergeStats,
      simulate: (source, options) => {
        runs++;
        return simulate(source, options);
      },
    };
    const session = new HushSession(bytes, counting);
    for (const level of QUIET_ORDER) session.quietTimes(level);
    expect(runs).toBe(3);
    session.slicedTimes();
    expect(runs).toBe(4);
    for (const level of QUIET_ORDER) session.run({ ...base, level });
    expect(runs).toBe(4);
    const { report } = session.run({ ...base, level: 'night', protectSurface: false, marginMinutes: 0, quietHours: [{ start: '12:10', end: '12:40' }] });
    expect(report.switches.length).toBeGreaterThan(0);
    expect(runs).toBe(5);
  });

  it('takes over what a session on another thread worked out', () => {
    let runs = 0;
    const session = new HushSession(bytes, { indexGcode, mergeStats, simulate: (source, options) => (runs++, simulate(source, options)) });
    session.slicedTimes();
    for (const [question, simulations] of [
      [{ ...base, level: 'night' }, 0],
      [{ ...base, level: 'silent', protectSurface: true, marginMinutes: 0, quietHours: [{ start: '12:10', end: '12:40' }] }, 1],
    ] as Array<[HushOptions, number]>) {
      // A structured clone is what crossing between threads does to it.
      session.learn(question.level, question, structuredClone(new HushSession(bytes).handOver(question.level, question)!));
      runs = 0;
      const again = session.run(question);
      expect(runs).toBe(simulations);
      const fresh = hush(bytes, question);
      expect(Buffer.compare(again.output, fresh.output)).toBe(0);
      expect(again.report).toEqual(fresh.report);
      expect(again.after).toEqual(fresh.after);
    }
  });

  it('is previewed to within seconds, with the same quiet layers', { timeout: 120_000 }, () => {
    const session = new HushSession(bytes);
    for (const question of QUESTIONS) {
      const protectSurface = question.protectSurface ?? question.quietHours !== undefined;
      const quiet: PrintTimes['quiet'] = {};
      for (const level of QUIET_ORDER) quiet[level] = session.quietTimes(level, { ...question, protectSurface });
      if (typeof question.level !== 'string') quiet[question.level.id] = session.quietTimes(question.level, { ...question, protectSurface });
      const { report } = session.run({ ...question, protectSurface });
      const seen = previewPlan({ ...session.slicedTimes(), quiet }, { marginMinutes: 10, ...question, ...base })!;
      expect(seen).not.toBeNull();
      const levels = seen.stretches.flatMap((s) => new Array<string>(s.lastLayer - s.firstLayer + 1).fill(s.level));
      expect(seen.stretches.every((s) => s.quiet === (s.level !== 'normal'))).toBe(true);
      expect(levels).toEqual(report.layers.map((layer) => layer.level));
      expect(seen.loosened).toBe((report.finishBy ?? report.budget)?.loosened ?? false);
      if (seen.loosened) {
        // The engine goes on from here by simulating; it starts close.
        expect(Math.abs(seen.after - report.after.time)).toBeLessThan(180);
        expect(seen.deadlineMet).toBe(report.finishBy?.met ?? null);
        continue;
      }
      expect(seen.before).toBeCloseTo(report.before.time, 6);
      expect(Math.abs(seen.after - report.after.time)).toBeLessThan(3);
      if (report.finishBy) expect(seen.deadlineMet).toBe(report.finishBy.met);
      const quietLayers = report.layers.filter((layer) => layer.level !== 'normal');
      const total = (counts: number[]): number => counts.reduce((sum, count) => sum + count, 0);
      expect(seen.hardStarts!.before).toBe(total(quietLayers.map((layer) => layer.sliced.hardStarts)));
      // Where the level changes, one start more or less may be hard.
      expect(Math.abs(seen.hardStarts!.after - total(quietLayers.map((layer) => layer.hardStarts)))).toBeLessThanOrEqual(2 * report.switches.length);
    }
  });
});
