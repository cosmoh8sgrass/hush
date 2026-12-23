import { describe, expect, it } from 'vitest';
import { HushError } from '../src/errors.js';
import { hush } from '../src/hush.js';
import { LEVELS, ownLimits } from '../src/levels.js';
import { checkInvariants } from '../src/invariants.js';
import { loosen, positionOf } from '../src/tune.js';
import { readHushHeader, unhush } from '../src/unhush.js';
import type { HushOptions, HushResult } from '../src/types.js';
import { bytes, COVER_LINE, END_BLOCK, START_BLOCK, crossingFile, endBlock, fakeSim, fixture, layer, lines, only, richFile, text } from './fixtures.js';
import type { Fixture } from './fixtures.js';

const IST = 330;
function ist(hours: number, minutes = 0, day = 21): number {
  return Date.UTC(2026, 11, day, hours, minutes) - IST * 60_000;
}

/**
 * With this simulator a layer of `crossingFile` takes 600 s as sliced, 1000 s at Evening,
 * 1500 s at Night and 2500 s at Silent; the start block takes 300 s and the end block 20 s.
 */
const sim = () => fakeSim({ scale: 3000, lead: 300, tail: 20 });
const at9pm: Pick<HushOptions, 'startAt' | 'utcOffsetMinutes'> = { startAt: ist(21, 0), utcOffsetMinutes: IST };

function expectSafe(file: Fixture, result: ReturnType<typeof hush>): void {
  const quietLayers = result.report.layers.map((l) => l.level !== 'normal');
  expect(checkInvariants(file.bytes, result.output, { index: file.index, quietLayers }).violations).toEqual([]);
  expect(text(unhush(result.output))).toBe(file.text);
}

describe('hush, whole print', () => {
  it('makes every layer quiet and reports what it costs', () => {
    const file = crossingFile(6);
    const deps = sim();
    const result = hush(file.bytes, { level: 'night', ...at9pm }, deps);
    const report = result.report;
    expect(report.policy.id).toBe('night');
    expect(report.before.time).toBeCloseTo(300 + 6 * 600 + 20, 6);
    expect(report.after.time).toBeCloseTo(300 + 6 * 1500 + 20, 6);
    expect(report.timeAddedSeconds).toBeCloseTo(5400, 6);
    expect(report.timeAddedPercent).toBeCloseTo((5400 / 3920) * 100, 6);
    // The end block runs quiet with the last layer.
    expect(report.endQuiet).toBe(true);
    expect(report.quietSeconds).toBeCloseTo(9020, 6);
    expect(report.before.finishAt).toBeCloseTo(ist(21, 0) + 3920_000, 3);
    expect(report.after.finishAt).toBeCloseTo(ist(21, 0) + 9320_000, 3);
    expect(report.layers.map((l) => l.level)).toEqual(['night', 'night', 'night', 'night', 'night', 'night']);
    expect(report.layers[1]?.startTime).toBeCloseTo(300 + 1500, 6);
    expect(report.layers[1]?.endTime).toBeCloseTo(300 + 3000, 6);
    expect(report.layers[1]?.z).toBe(0.4);
    expect(report.switches).toEqual([]);
    expect(report.finishBy).toBeNull();
    expect(report.abBlocks).toBeNull();
    expect(report.quietStretch?.before.time).toBeCloseTo(3620, 6);
    expect(report.quietStretch?.after.time).toBeCloseTo(9020, 6);
    expect(report.edits.feedRatesCapped).toBe(6);
    // Nothing changes part-way up, so there is no surface to protect.
    expect(report.protectSurface).toBe(false);
    expect(readHushHeader(result.output)?.lines).toContain('protect_surface=0');
    expect(report.limitAuxFan).toBe(true);
    expect(report.startAt).toBe(ist(21, 0));
    expect(report.utcOffsetMinutes).toBe(IST);
    expect(result.before.total.time).toBeCloseTo(3920, 6);
    expect(result.after.total.time).toBeCloseTo(9320, 6);
    expectSafe(file, result);
    // The sliced file, and the file at Night, which is also the final file.
    expect(deps.runs()).toBe(2);
  });

  it('gives the same bytes on every run, whatever the clock says', () => {
    const file = crossingFile(4);
    const a = hush(file.bytes, { level: 'evening', startAt: ist(8, 0), utcOffsetMinutes: 0 }, sim());
    const b = hush(file.bytes, { level: 'evening', startAt: ist(23, 0), utcOffsetMinutes: IST }, sim());
    expect(text(a.output)).toBe(text(b.output));
    expect(readHushHeader(a.output)?.lines).toContain('mode=whole_print');
  });

  it('accepts a custom policy and names it in the plan', () => {
    const file = crossingFile(3);
    const result = hush(file.bytes, { level: { ...only({ travelSpeed: 100 }), id: 'library', label: 'Library' } }, sim());
    expect(result.report.layers.map((l) => l.level)).toEqual(['library', 'library', 'library']);
    expect(result.report.after.time).toBeCloseTo(300 + 3 * 3000 + 20, 6);
    expectSafe(file, result);
  });

  it('restores a file Hush has already processed before planning it again', () => {
    const file = crossingFile(5);
    const silent = hush(file.bytes, { level: 'silent' }, sim());
    const again = hush(silent.output, { level: 'night' }, sim());
    const direct = hush(file.bytes, { level: 'night' }, sim());
    expect(text(again.output)).toBe(text(direct.output));
    expect(again.report.before.time).toBeCloseTo(direct.report.before.time, 6);
    expectSafe(file, again);
  });

  it('reports progress from 0 to 1 without going backwards', () => {
    const file = crossingFile(12);
    const seen: number[] = [];
    const stages = new Set<string>();
    hush(
      file.bytes,
      {
        level: 'silent',
        ...at9pm,
        quietHours: [{ start: '22:00', end: '07:00' }],
        finishBy: ist(1, 30, 22),
        onProgress: (f, stage) => {
          seen.push(f);
          stages.add(stage);
        },
      },
      sim(),
    );
    expect(seen[0]).toBe(0);
    expect(seen[seen.length - 1]).toBe(1);
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1] as number);
    expect(stages.has('Simulating the print as sliced')).toBe(true);
    expect(stages.size).toBeGreaterThan(3);
  });
});

describe('hush, quiet hours', () => {
  const tenToSeven = [{ start: '22:00', end: '07:00' }];

  it('rewrites only the layers that fall inside the window, with the margin', () => {
    const file = crossingFile(12);
    const deps = sim();
    const result = hush(file.bytes, { level: 'night', ...at9pm, quietHours: tenToSeven }, deps);
    const report = result.report;
    // Layers start at 21:05 and take 10 minutes. With the default 10-minute margin layer 4
    // (21:45 to 21:55) is the first to touch 21:50.
    expect(report.layers.map((l) => l.level)).toEqual(['normal', 'normal', 'normal', 'normal', ...new Array<string>(8).fill('night')]);
    expect(report.switches).toHaveLength(1);
    expect(report.switches[0]).toMatchObject({ layer: 4, z: 1, from: 'normal', to: 'night' });
    expect(report.switches[0]?.atSeconds).toBeCloseTo(300 + 4 * 600, 6);
    expect(report.switches[0]?.atClock).toBeCloseTo(ist(21, 45), 3);
    expect(report.after.time).toBeCloseTo(300 + 4 * 600 + 8 * 1500 + 20, 6);
    expect(report.quietSeconds).toBeCloseTo(8 * 1500 + 20, 6);
    expect(report.quietStretch?.before.time).toBeCloseTo(8 * 600 + 20, 6);
    expect(report.quietStretch?.after.time).toBeCloseTo(8 * 1500 + 20, 6);
    expect(report.warnings).toEqual([]);
    expect(report.protectSurface).toBe(true);
    expectSafe(file, result);
    // Sliced, whole file at Night for the layer times, and the final mixed file.
    expect(deps.runs()).toBe(3);
    const header = readHushHeader(result.output)?.lines ?? [];
    expect(header).toContain('plan=1-4:normal,5-12:night');
    expect(header).toContain('mode=quiet_hours windows=22:00-07:00 margin_min=10');
    expect(header).toContain('start=2026-12-21T21:00 utc_offset_min=330');
  });

  it('leaves outer walls unprotected when the quiet hours cover every layer, unless told otherwise', () => {
    const file = crossingFile(4);
    const deps = sim();
    const result = hush(file.bytes, { level: 'night', startAt: ist(22, 0), utcOffsetMinutes: IST, quietHours: tenToSeven }, deps);
    expect(result.report.layers.every((l) => l.level === 'night')).toBe(true);
    expect(result.report.protectSurface).toBe(false);
    expect(readHushHeader(result.output)?.lines).toContain('protect_surface=0');
    // Sliced, whole file with walls protected for the plan, and again without for the final file.
    expect(deps.runs()).toBe(3);
    const kept = hush(file.bytes, { level: 'night', startAt: ist(22, 0), utcOffsetMinutes: IST, quietHours: tenToSeven, protectSurface: true }, sim());
    expect(kept.report.protectSurface).toBe(true);
    expect(hush(file.bytes, { level: 'night', ...at9pm, quietHours: tenToSeven, protectSurface: false }, sim()).report.protectSurface).toBe(false);
  });

  it('says in plain words that the start-up routine runs as sliced when the print starts in the quiet hours', () => {
    const file = crossingFile(4);
    const result = hush(file.bytes, { level: 'night', startAt: ist(23, 0), utcOffsetMinutes: IST, quietHours: tenToSeven }, sim());
    expect(result.report.warnings.map((w) => w.code)).toEqual(['start-not-quiet']);
    expect(result.report.warnings[0]?.message).toBe(
      "The print starts inside the quiet hours, but its first 5 minutes run as sliced: the printer's start-up routine (heating, homing and its checks and calibration) is left exactly as it is. The quiet part begins with the first layer.",
    );
  });

  it('honours a margin of zero', () => {
    const file = crossingFile(12);
    const result = hush(file.bytes, { level: 'night', ...at9pm, quietHours: tenToSeven, marginMinutes: 0 }, sim());
    expect(result.report.switches[0]?.layer).toBe(5);
  });

  it('goes back to the sliced file when the window ends', () => {
    const file = crossingFile(12);
    const result = hush(file.bytes, { level: 'night', ...at9pm, quietHours: [{ start: '21:20', end: '21:50' }], marginMinutes: 0 }, sim());
    // Layer 0 ends at 21:15. Layer 1 (21:15 to 21:25 as sliced) is inside and runs to 21:40 when quiet;
    // layer 2 (21:40 to 21:50 as sliced) is inside and runs to 22:05; layer 3 starts after the window.
    expect(result.report.layers.map((l) => l.level)).toEqual(['normal', 'night', 'night', ...new Array<string>(9).fill('normal')]);
    expect(result.report.switches.map((s) => [s.layer, s.from, s.to])).toEqual([
      [1, 'normal', 'night'],
      [3, 'night', 'normal'],
    ]);
    expectSafe(file, result);
  });

  it('changes nothing and says why when the quiet hours never overlap the print', () => {
    const file = crossingFile(6);
    const deps = sim();
    const result = hush(file.bytes, { level: 'night', ...at9pm, quietHours: [{ start: '02:00', end: '05:00' }] }, deps);
    expect(result.output).toBe(file.bytes);
    expect(result.report.warnings.map((w) => w.code)).toEqual(['quiet-hours-not-reached']);
    expect(result.report.warnings[0]?.message).toBe(
      'The print runs from 21:00 on Monday to 22:05 on Monday and never reaches the quiet hours, so nothing was changed.',
    );
    expect(result.report.timeAddedSeconds).toBe(0);
    expect(result.report.quietStretch).toBeNull();
    expect(result.report.layers.every((l) => l.level === 'normal')).toBe(true);
    expect(deps.runs()).toBe(1);
  });

  it('rejects quiet hours that are not times of day', () => {
    expect(() => hush(crossingFile(2).bytes, { level: 'night', quietHours: [{ start: '22', end: '7' }] }, sim())).toThrow(RangeError);
  });
});

describe('hush, finish-by', () => {
  it('leaves the limits alone when they are already fast enough', () => {
    const file = crossingFile(4);
    const deps = sim();
    // Silent: 300 + 4 x 2500 + 20 s = 172 minutes.
    const result = hush(file.bytes, { level: 'silent', ...at9pm, finishBy: ist(21, 0) + 180 * 60_000 }, deps);
    expect(result.report.finishBy).toEqual({
      requested: ist(21, 0) + 180 * 60_000,
      met: true,
      loosened: false,
      note: 'Silent finishes at 23:52 on Monday, 8 minutes before the finish-by time.',
    });
    expect(result.report.policy).toMatchObject({ id: 'silent', label: 'Silent', travelSpeed: 120 });
    expect(deps.runs()).toBe(2);
  });

  it('loosens them by no more than it takes to finish ten minutes early, with the fans as quiet as asked', () => {
    const file = crossingFile(4);
    const deps = sim();
    // Silent takes 10320 s. The limit is 7200 s, less ten minutes is 6600 s: 4 layers of 1570 s, or 191 mm/s.
    const result = hush(file.bytes, { level: 'silent', ...at9pm, finishBy: ist(23, 0) }, deps);
    const { policy, finishBy, after } = result.report;
    expect(after.time).toBeLessThanOrEqual(6620);
    expect(after.time).toBeGreaterThan(6575);
    expect(policy).toMatchObject({ id: 'silent', label: 'Silent, loosened', auxFanMax: LEVELS.silent.auxFanMax === 0 ? 0.5 : null, coverFanMax: 0 });
    expect(policy.travelSpeed).toBeGreaterThanOrEqual(190);
    expect(policy.travelSpeed).toBeLessThan(194);
    // Every limit moves, and none past the next level's.
    for (const cap of ['printSpeed', 'accel', 'zAccel', 'zVelocity', 'dockSpeed'] as const) {
      expect(policy[cap], cap).toBeGreaterThan(LEVELS.silent[cap] as number);
      expect(policy[cap], cap).toBeLessThanOrEqual(LEVELS.night[cap] as number);
    }
    expect(finishBy).toMatchObject({ requested: ist(23, 0), met: true, loosened: true });
    expect(finishBy?.note).toMatch(
      /^Silent would finish 52 minutes after the finish-by time, so the limits are loosened just enough: up to 19\d mm\/s travel, 1\d\d mm\/s printing and 2,\d{3} mm\/s² acceleration\. The print finishes at 22:\d\d on Monday, \d+ minutes before it\.$/,
    );
    expect(result.report.layers.every((l) => l.level === 'silent')).toBe(true);
    expect(deps.runs()).toBeLessThanOrEqual(2 + 3);
    expectSafe(file, result);
    // The file says which limits it was made with.
    expect(readHushHeader(result.output)?.lines).toContainEqual(expect.stringContaining(`policy id=silent travel=${policy.travelSpeed} `));
  });

  it('goes past Evening when it has to, as far as the print as sliced', () => {
    const file = crossingFile(4);
    // Evening takes 4320 s and the print as sliced 2720 s; the limit is 3600 s.
    const result = hush(file.bytes, { level: 'silent', ...at9pm, finishBy: ist(22, 0) }, sim());
    expect(result.report.finishBy).toMatchObject({ met: true, loosened: true });
    expect(result.report.policy.travelSpeed).toBeGreaterThan(300);
    expect(result.report.policy.travelSpeed).toBeLessThan(500);
    expect(result.report.after.time).toBeLessThanOrEqual(3000);
    // Ten minutes early is out of reach here, so on time will do: as sliced it takes 45 minutes and 20 seconds.
    const tight = hush(file.bytes, { level: 'silent', ...at9pm, finishBy: ist(21, 50) }, sim());
    expect(tight.report.finishBy).toMatchObject({ met: true, loosened: true });
    expect(tight.report.after.time).toBeGreaterThan(2880);
    expect(tight.report.after.time).toBeLessThanOrEqual(3000);
    const none = hush(file.bytes, { level: 'silent', ...at9pm, finishBy: ist(21, 45) + 30_000 }, sim());
    expect(none.output).toBe(file.bytes);
    expect(none.report.finishBy).toEqual({
      requested: ist(21, 45) + 30_000,
      met: true,
      loosened: false,
      note: 'Silent would finish 127 minutes after the finish-by time, and there is no time for anything quieter than the print as sliced, so nothing was changed. The print finishes at 21:45 on Monday, 0 minutes before it.',
    });
  });

  it('stays at Evening and says how late it is when even the sliced print would be late', () => {
    const file = crossingFile(4);
    // As sliced: 300 + 4 x 600 + 20 = 2720 s; the limit is 2400 s.
    const result = hush(file.bytes, { level: 'night', ...at9pm, finishBy: ist(21, 40) }, sim());
    expect(result.report.policy).toMatchObject({ id: 'night', travelSpeed: 300, accel: 5000 });
    expect(result.report.finishBy).toEqual({
      requested: ist(21, 40),
      met: false,
      loosened: true,
      note:
        'Night would finish 66 minutes after the finish-by time, so the limits are loosened to those of Evening: up to 300 mm/s travel, 200 mm/s printing and 5,000 mm/s² acceleration.' +
        ' The print finishes at 22:12 on Monday, 32 minutes after it. The print as sliced would already finish 6 minutes after it.',
    });
    const evening = hush(file.bytes, { level: 'evening', ...at9pm, finishBy: ist(21, 40) }, sim());
    expect(evening.report.policy).toEqual(LEVELS.evening);
    expect(evening.report.finishBy).toMatchObject({ met: false, loosened: false });
    expect(evening.report.finishBy?.note).toBe('Evening would finish 32 minutes after the finish-by time, and looser limits would not help. The print as sliced would already finish 6 minutes after it.');
  });

  it("loosens an owner's own limits the same way, and never adds one they left out", () => {
    const file = crossingFile(4);
    const slow = { ...only({ travelSpeed: 100 }), id: 'library', label: 'Library' };
    // 300 + 4 x 3000 + 20 = 12320 s against 9000 s: 4 layers of 2020 s with ten minutes to spare.
    const result = hush(file.bytes, { level: slow, ...at9pm, finishBy: ist(23, 30) }, sim());
    expect(result.report.finishBy).toMatchObject({ met: true, loosened: true });
    expect(result.report.policy).toMatchObject({ id: 'library', label: 'Library, loosened', accel: null, printSpeed: null, zAccel: null, auxFanMax: null });
    expect(result.report.after.time).toBeLessThanOrEqual(8400);
    expect(result.report.after.time).toBeGreaterThan(8200);
  });

  it('counts only the quiet layers against the finish time when there are quiet hours', () => {
    const file = crossingFile(12);
    // With 22:00 to 07:00 and a 10-minute margin, layers 4 to 11 are quiet.
    // Silent: 300 + 2400 + 8 x 2500 + 20 = 22720 s (03:18).
    const options: HushOptions = { level: 'silent', ...at9pm, quietHours: [{ start: '22:00', end: '07:00' }] };
    const loosened = hush(file.bytes, { ...options, finishBy: ist(1, 30, 22) }, sim());
    expect(loosened.report.finishBy).toMatchObject({ met: true, loosened: true });
    expect(loosened.report.layers.map((l) => l.level)).toEqual([...new Array<string>(4).fill('normal'), ...new Array<string>(8).fill('silent')]);
    // Within a minute of ten to spare.
    expect(Math.abs(loosened.report.after.finishAt - ist(1, 20, 22))).toBeLessThan(60_000);
    expectSafe(file, loosened);
    expect(hush(file.bytes, { ...options, finishBy: ist(3, 30, 22) }, sim()).report.finishBy).toMatchObject({ met: true, loosened: false });
  });

  it('reports against the deadline even when nothing is quiet', () => {
    const file = crossingFile(4);
    const result = hush(file.bytes, { level: 'night', ...at9pm, quietHours: [{ start: '02:00', end: '05:00' }], finishBy: ist(22, 0) }, sim());
    expect(result.report.finishBy).toEqual({
      requested: ist(22, 0),
      met: true,
      loosened: false,
      note: 'Nothing was changed. The print finishes at 21:45 on Monday, 14 minutes before the finish-by time.',
    });
  });
});

describe('hush, a time budget', () => {
  it('loosens the limits until the print gains no more than allowed, to the last minute', () => {
    const file = crossingFile(4);
    // Night gains 3600 s.
    const result = hush(file.bytes, { level: 'night', addAtMost: 1800 }, sim());
    expect(result.report.timeAddedSeconds).toBeLessThanOrEqual(1800);
    expect(result.report.timeAddedSeconds).toBeGreaterThan(1760);
    expect(result.report.finishBy).toBeNull();
    expect(result.report.budget).toMatchObject({ requested: 1800, loosened: true });
    expect(result.report.budget?.note).toMatch(
      /^Night would take 60 minutes longer than as sliced, so the limits are loosened: up to 2\d\d mm\/s travel, .* The print takes 30 minutes longer than as sliced, within the 30 minutes allowed\.$/,
    );
    expect(readHushHeader(result.output)?.lines).toContain('add_at_most_min=30');
    expectSafe(file, result);
  });

  it('changes nothing about a print that gains less, and says when there is no time for quiet', () => {
    const file = crossingFile(4);
    const enough = hush(file.bytes, { level: 'evening', addAtMost: 7200 }, sim());
    expect(enough.report.policy).toEqual(LEVELS.evening);
    expect(enough.report.budget).toEqual({ requested: 7200, loosened: false, note: 'The print takes 27 minutes longer than as sliced, within the 120 minutes allowed.' });
    const none = hush(file.bytes, { level: 'night', addAtMost: 0 }, sim());
    expect(none.output).toBe(file.bytes);
    expect(none.report.budget?.note).toBe(
      'Night would take 60 minutes longer than as sliced, and the 0 minutes allowed leave no time for anything quieter than the print as sliced, so nothing was changed.',
    );
    expect(() => hush(file.bytes, { level: 'night', addAtMost: 60, finishBy: ist(23, 0) }, sim())).toThrow(/either finishBy or addAtMost/);
  });
});

describe('hush, a level for each window', () => {
  const eveningThenNight = [
    { start: '20:00', end: '22:00', level: 'evening' as const },
    { start: '22:00', end: '07:00' },
  ];

  it('runs each stretch at its own level and reports both', () => {
    const file = crossingFile(20);
    const deps = sim();
    const result = hush(file.bytes, { level: 'night', startAt: ist(19, 0), utcOffsetMinutes: IST, quietHours: eveningThenNight }, deps);
    const { report } = result;
    // Layers from 19:05 as sliced; the fifth (19:45 to 19:55) touches 19:50. At Evening they take
    // 1000 s, so the eleventh starts at 21:25 and the twelfth, at 21:41, touches 21:50.
    expect(report.layers.map((l) => l.level)).toEqual([...new Array<string>(4).fill('normal'), ...new Array<string>(7).fill('evening'), ...new Array<string>(9).fill('night')]);
    expect(report.switches.map(({ from, to }) => [from, to])).toEqual([['normal', 'evening'], ['evening', 'night']]);
    expect(report.policies.map((p) => p.id)).toEqual(['night', 'evening']);
    expect(report.policy.id).toBe('night');
    expect(report.after.time).toBeCloseTo(300 + 4 * 600 + 7 * 1000 + 9 * 1500 + 20, 6);
    // Sliced, whole at each of the two levels, and the finished file.
    expect(deps.runs()).toBe(4);
    expectSafe(file, result);
    const header = readHushHeader(result.output)?.lines ?? [];
    expect(header).toContain('mode=quiet_hours windows=20:00-22:00:evening,22:00-07:00 margin_min=10');
    expect(header).toContain('plan=1-4:normal,5-11:evening,12-20:night');
    expect(header.filter((l) => l.startsWith('policy id='))).toHaveLength(2);
  });

  it('loosens the quietest window first for a finish time', () => {
    const file = crossingFile(20);
    const options: HushOptions = { level: 'night', startAt: ist(19, 0), utcOffsetMinutes: IST, quietHours: eveningThenNight };
    // On its own it ends at 01:27.
    const result = hush(file.bytes, { ...options, finishBy: ist(0, 45, 22) }, sim());
    expect(result.report.finishBy).toMatchObject({ met: true, loosened: true });
    const [night, evening] = result.report.policies;
    expect(night?.travelSpeed).toBeGreaterThan(200);
    expect(night?.travelSpeed).toBeLessThanOrEqual(300);
    expect(evening?.travelSpeed).toBe(300);
    expect(result.report.finishBy?.note).toMatch(/^Night and Evening would finish 42 minutes after/);
    expectSafe(file, result);
  });
});

describe('hush, own limits', () => {
  it('starts from a level, changes what the owner set, and keeps dock moves in step with travel', () => {
    const own = ownLimits('night', { travelSpeed: 250, partFanMax: 0.4 });
    expect(own).toEqual({ ...LEVELS.night, description: undefined, id: 'own', label: 'Own limits', travelSpeed: 250, dockSpeed: 250, partFanMax: 0.4 });
    // Under 170 mm/s the firmware's own nozzle wipe would slow down with it.
    expect(ownLimits('night', { travelSpeed: 90 }).dockSpeed).toBe(170);
    expect(ownLimits('night', { travelSpeed: null }).dockSpeed).toBeNull();
    expect(ownLimits('silent', { accel: 3000 }).dockSpeed).toBe(170);
    const file = crossingFile(3);
    const result = hush(file.bytes, { level: own }, sim());
    expect(result.report.after.time).toBeCloseTo(300 + 3 * 1200 + 20, 6);
    expectSafe(file, result);
  });

  it('joins speeds to avoid that touch, and keeps the dock moves out of them down to the speed of the nozzle wipe', () => {
    const own = ownLimits('night', { avoidSpeeds: [{ from: 180, to: 230 }, { from: 90, to: 120 }, { from: 110, to: 140 }] });
    expect(own.avoidSpeeds).toEqual([{ from: 90, to: 140 }, { from: 180, to: 230 }]);
    expect(own.dockSpeed).toBe(180);
    expect(ownLimits('night', { avoidSpeeds: [{ from: 120, to: 230 }] }).dockSpeed).toBe(170);
    expect(() => ownLimits('night', { avoidSpeeds: [{ from: 180, to: 180 }] })).toThrow(/avoidSpeeds/);
    expect(() => ownLimits('night', { avoidSpeeds: [{ from: 0, to: 180 }] })).toThrow(/avoidSpeeds/);
  });

  it('goes less far around speeds to avoid before it is late', () => {
    const own = ownLimits('evening', { travelSpeed: null, printSpeed: null, accel: null, avoidSpeeds: [{ from: 100, to: 400 }] });
    expect(positionOf(own)).toBe(2);
    expect(loosen(own, 2).avoidSpeeds).toEqual(own.avoidSpeeds);
    // Half-way by ratio, and gone where nothing is slowed.
    expect(loosen(own, 2.5).avoidSpeeds).toEqual([{ from: 200, to: 400 }]);
    expect(loosen(own, 3).avoidSpeeds).toEqual([]);
  });

  it('refuses numbers that would stall the print', () => {
    expect(() => ownLimits('night', { travelSpeed: 0 })).toThrow(/travelSpeed is 0/);
    expect(() => ownLimits('night', { accel: 10 })).toThrow(/accel is 10/);
    expect(() => ownLimits('night', { auxFanMax: 40 })).toThrow(/auxFanMax is 40/);
  });
});

describe('hush, the chamber light', () => {
  const light = (result: HushResult): string[] => lines(result.output).filter((l) => l.startsWith('SET_LED'));
  const tenToSeven = [{ start: '22:00', end: '07:00' }];

  it('goes off when the quiet hours begin and on again after them, when the file had it on', () => {
    const file = crossingFile(40, { start: [...START_BLOCK, 'TIMELAPSE_START'] });
    const options: HushOptions = { level: 'night', ...at9pm, quietHours: tenToSeven, lightOff: true };
    const result = hush(file.bytes, options, sim());
    expect(light(result)).toEqual(['SET_LED LED=cavity_led WHITE=0 ; hush+', 'SET_LED LED=cavity_led WHITE=1 ; hush+']);
    expect(result.report.edits.lightLinesAdded).toBe(2);
    expect(result.report.lightOff).toBe(true);
    expect(result.report.warnings.map((w) => w.code)).toEqual(['light-off']);
    expectSafe(file, result);
    // Asked for by its owner only.
    expect(light(hush(file.bytes, { ...options, lightOff: false }, sim()))).toEqual([]);
  });

  it('stays off when the print ends at night, and is not switched on by Hush when the file never did', () => {
    const night = hush(crossingFile(12, { start: [...START_BLOCK, 'TIMELAPSE_START'] }).bytes, { level: 'night', ...at9pm, quietHours: tenToSeven, lightOff: true }, sim());
    expect(light(night)).toEqual(['SET_LED LED=cavity_led WHITE=0 ; hush+']);
    const file = crossingFile(40);
    const unlit = hush(file.bytes, { level: 'night', ...at9pm, quietHours: tenToSeven, lightOff: true }, sim());
    expect(light(unlit)).toEqual(['SET_LED LED=cavity_led WHITE=0 ; hush+']);
    expect(unlit.report.warnings).toEqual([]);
    expectSafe(file, unlit);
  });

  it('follows the file when it switches the light itself, before or during the quiet hours', () => {
    const plain = lines(crossingFile(40).bytes);
    const LAYER = ';LAYER_CHANGE';
    /** The print with `line` in its layer `n`. */
    const lit = (n: number, line: string): Uint8Array => {
      let seen = 0;
      return bytes(plain.flatMap((l) => (l === LAYER && seen++ === n ? [l, line] : [l])).join('\n') + '\n');
    };
    const options: HushOptions = { level: 'night', ...at9pm, quietHours: tenToSeven, lightOff: true };
    const quietAt = hush(lit(0, 'M400'), options, sim()).report.layers.findIndex((l) => l.level !== 'normal');
    expect(quietAt).toBeGreaterThan(1);

    const before = hush(lit(1, 'SET_LED LED=cavity_led WHITE=1'), options, sim());
    expect(light(before)).toEqual(['SET_LED LED=cavity_led WHITE=1', 'SET_LED LED=cavity_led WHITE=0 ; hush+', 'SET_LED LED=cavity_led WHITE=1 ; hush+']);
    expect(before.report.warnings.map((w) => w.code)).toEqual(['light-off']);

    const during = hush(lit(quietAt + 1, 'SET_LED LED=cavity_led WHITE=1'), options, sim());
    expect(light(during)).toEqual(['SET_LED LED=cavity_led WHITE=0 ; hush+', 'SET_LED LED=cavity_led WHITE=1', 'SET_LED LED=cavity_led WHITE=0 ; hush+', 'SET_LED LED=cavity_led WHITE=1 ; hush+']);
  });
});

describe('hush, A/B test', () => {
  it('alternates normal and quiet blocks after the first two layers, lists them, and warns when there are too few', () => {
    const file = crossingFile(14);
    const result = hush(file.bytes, { level: 'night', ...at9pm, abTest: true }, sim());
    const report = result.report;
    // One layer outlasts the longest block, so blocks are counted in layers: here two each.
    const N = 'normal';
    const Q = 'night';
    expect(report.layers.map((l) => l.level)).toEqual([N, N, N, N, Q, Q, N, N, Q, Q, N, N, Q, Q]);
    expect(report.abBlocks).toHaveLength(6);
    expect(report.abBlocks?.[0]).toMatchObject({ index: 0, quiet: false, level: 'normal', firstLayer: 2, lastLayer: 3 });
    expect(report.abBlocks?.[1]).toMatchObject({ index: 1, quiet: true, level: 'night', firstLayer: 4, lastLayer: 5 });
    expect(report.abBlocks?.[1]?.start).toBeCloseTo(300 + 4 * 600, 6);
    expect(report.abBlocks?.[1]?.end).toBeCloseTo(300 + 4 * 600 + 2 * 1500, 6);
    expect(report.switches).toHaveLength(5);
    expect(report.protectSurface).toBe(false);
    expect(report.warnings.map((w) => w.code)).toEqual(['ab-test-few-blocks']);
    expect(report.warnings[0]?.message).toContain('room for only 6 blocks');
    expect(readHushHeader(result.output)?.lines).toContain('mode=ab_test');
    expectSafe(file, result);
  });

  it('ignores quiet hours and finish-by', () => {
    const file = crossingFile(9);
    const result = hush(file.bytes, { level: 'night', ...at9pm, abTest: true, quietHours: [{ start: '00:00', end: '00:00' }], finishBy: ist(21, 1) }, sim());
    expect(result.report.finishBy).toBeNull();
    expect(result.report.layers.map((l) => l.level)).toEqual(['normal', 'normal', 'normal', 'normal', 'night', 'night', 'normal', 'normal', 'night']);
    expect(result.report.abBlocks).toHaveLength(4);
  });

  it('warns when the print is too short to alternate', () => {
    const file = crossingFile(3);
    const result = hush(file.bytes, { level: 'night', abTest: true }, sim());
    expect(result.output).toBe(file.bytes);
    expect(result.report.warnings.map((w) => w.code)).toEqual(['ab-test-too-short']);
    expect(result.report.abBlocks).toHaveLength(1);
  });
});

describe('hush, guards and warnings', () => {
  it('refuses a file that was not sliced for the U1', () => {
    const file = crossingFile(3, { end: endBlock({ printer: 'Bambu Lab X1 Carbon' }) });
    let thrown: unknown;
    try {
      hush(file.bytes, { level: 'night' }, sim());
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(HushError);
    expect((thrown as HushError).code).toBe('not-u1');
    expect((thrown as HushError).message).toContain('"Bambu Lab X1 Carbon"');
    // The message is shown in the web app and the CLI alike, so it names neither's controls.
    expect((thrown as HushError).message).not.toMatch(/force|option|flag/i);
  });

  it('refuses a print that breaks off, whose heaters nobody would switch off, whatever printer it seems to be for', () => {
    const whole = crossingFile(3).bytes;
    const half = whole.subarray(0, Math.floor(whole.length * 0.7));
    expect(() => hush(half, { level: 'night' }, sim())).toThrow('This print is not complete');
    expect(hush(half, { level: 'night', force: true }, sim()).report.warnings.map((w) => w.code)).toContain('breaks-off');
  });

  it('calls a file that is not a slicer output not sliced, rather than sliced for another printer', () => {
    let thrown: unknown;
    try {
      hush(new TextEncoder().encode('Shopping list\nfilament\nnozzle wipes\n'), { level: 'night', force: true });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(HushError);
    expect((thrown as HushError).code).toBe('not-sliced');
  });

  it('processes it with force, and warns', () => {
    const file = crossingFile(3, { end: endBlock({ printer: 'Bambu Lab X1 Carbon' }) });
    const result = hush(file.bytes, { level: 'night', force: true }, sim());
    expect(result.report.warnings.map((w) => w.code)).toContain('not-u1');
    expect(result.report.warnings.find((w) => w.code === 'not-u1')?.message).not.toMatch(/force|option|flag/i);
    expect(result.report.edits.feedRatesCapped).toBe(3);
  });

  it('changes nothing in a file without layers, and warns', () => {
    const file = fixture([]);
    const deps = sim();
    const result = hush(file.bytes, { level: 'night' }, deps);
    expect(result.output).toBe(file.bytes);
    expect(result.after).toBe(result.before);
    expect(result.report.warnings.map((w) => w.code)).toEqual(['no-layers']);
    expect(result.report.layers).toEqual([]);
    expect(result.report.timeAddedSeconds).toBe(0);
    expect(deps.runs()).toBe(1);
  });

  it('warns when every speed cap of the level is above what the file already uses', () => {
    const slow = fixture([layer(0.2, ['G1 X130 Y30 F6000']), layer(0.4, ['G1 X30 Y30 F6000'])]);
    const result = hush(slow.bytes, { level: 'evening' }, sim());
    expect(result.report.warnings.map((w) => w.code)).toEqual(['already-slower']);
    expect(result.report.warnings[0]?.message).toBe(
      'Every speed cap of Evening is at or above the speeds this file already uses in the quiet layers, so no feed rate was changed.',
    );
    expect(result.report.edits.feedRatesCapped).toBe(0);
    const fast = hush(crossingFile(2).bytes, { level: 'evening' }, sim());
    expect(fast.report.warnings).toEqual([]);
  });

  const fanLayers = [layer(0.2, ['M106 P2 S178', 'G1 X130 Y30 F30000']), layer(0.4, ['G1 X30 Y30 F30000'])];

  it('warns about a fan cap on a filament that relies on cooling', () => {
    const pla = hush(fixture(fanLayers).bytes, { level: 'night' }, sim());
    expect(pla.report.warnings.map((w) => w.code)).toEqual(['fan-cap-risk']);
    expect(pla.report.warnings[0]?.message).toContain('this print uses PLA');
    expect(lines(pla.output)).toContain('M106 P2 S127 ; hush S=178');
    const petg = hush(fixture(fanLayers, { end: endBlock({ filament: 'PETG;ABS' }) }).bytes, { level: 'night' }, sim());
    expect(petg.report.warnings).toEqual([]);
    // Evening has no fan cap, so there is nothing to warn about.
    const evening = hush(fixture(fanLayers).bytes, { level: 'evening' }, sim());
    expect(evening.report.warnings).toEqual([]);
    expect(lines(evening.output)).toContain('M106 P2 S178');
  });

  it('switches the auxiliary fan off at Silent only when the filament allows it', () => {
    const petg = hush(fixture(fanLayers, { end: endBlock({ filament: 'PETG;ASA' }) }).bytes, { level: 'silent' }, sim());
    expect(petg.report.policy.auxFanMax).toBe(0);
    expect(lines(petg.output)).toContain('M106 P2 S0 ; hush S=178');
    expect(petg.report.warnings).toEqual([]);

    const pla = hush(fixture(fanLayers, { end: endBlock({ filament: 'PETG;PLA-CF' }) }).bytes, { level: 'silent' }, sim());
    expect(pla.report.policy.auxFanMax).toBe(0.5);
    expect(lines(pla.output)).toContain('M106 P2 S127 ; hush S=178');
    expect(pla.report.warnings.map((w) => w.code)).toEqual(['aux-fan-kept', 'fan-cap-risk']);
    expect(pla.report.warnings[0]?.message).toBe('PLA relies on the auxiliary fan for cooling, so Silent limits that fan to 50 % instead of switching it off.');

    const unknown = hush(fixture(fanLayers, { end: endBlock({ filament: null }) }).bytes, { level: 'silent' }, sim());
    expect(unknown.report.policy.auxFanMax).toBe(0.5);
    expect(unknown.report.warnings.map((w) => w.code)).toEqual(['aux-fan-kept']);
  });

  it('leaves the auxiliary fan as sliced at every level with limitAuxFan off, so there is no fan to warn about', () => {
    for (const level of ['evening', 'night', 'silent'] as const) {
      const result = hush(fixture(fanLayers).bytes, { level, limitAuxFan: false }, sim());
      expect(lines(result.output)).toContain('M106 P2 S178');
      expect(result.report.policy.auxFanMax).toBeNull();
      expect(result.report.limitAuxFan).toBe(false);
      expect(result.report.warnings).toEqual([]);
    }
    const custom = hush(fixture(fanLayers).bytes, { level: { ...LEVELS.night, id: 'mine', label: 'Mine' }, limitAuxFan: false }, sim());
    expect(lines(custom.output)).toContain('M106 P2 S178');
  });

  it('quiets the fan of the top cover at Night and Silent, and leaves it as sliced with limitCoverFan off', () => {
    const file = fixture(fanLayers, { start: [...START_BLOCK, COVER_LINE] });
    const speeds = (result: HushResult): string[] => lines(result.output).flatMap((l) => (l.startsWith('SET_PURIFIER_MODE') ? [/FAN_SPEED=(\S+)/.exec(l)?.[1] as string] : []));
    expect(speeds(hush(file.bytes, { level: 'evening' }, sim()))).toEqual(['0.6']);
    expect(speeds(hush(file.bytes, { level: 'night' }, sim()))).toEqual(['0.6', '0.3']);
    expect(speeds(hush(file.bytes, { level: 'silent' }, sim()))).toEqual(['0.6', '0']);
    const off = hush(file.bytes, { level: 'silent', limitCoverFan: false }, sim());
    expect(speeds(off)).toEqual(['0.6']);
    expect(off.report.limitCoverFan).toBe(false);
    expect(off.report.policy.auxFanMax).toBe(0.5);
  });

  it('rejects a level that is not a quiet level, and impossible options', () => {
    const file = crossingFile(2);
    expect(() => hush(file.bytes, { level: 'normal' as unknown as 'night' }, sim())).toThrow(RangeError);
    expect(() => hush(file.bytes, { level: only({ travelSpeed: 0 }) }, sim())).toThrow(RangeError);
    expect(() => hush(file.bytes, { level: 'night', marginMinutes: -5 }, sim())).toThrow(RangeError);
  });

  // A dock cap below the firmware's F10000 nozzle wipe slows that wipe (see the rewrite test),
  // and a Z speed cap below the 10 mm/s Z homing speed slows the stall-detection homing of the
  // next print when a quiet print is cancelled (lava/printer.cfg [stepper_z] homing_speed).
  it('rejects a custom policy whose dock or Z speed cap would slow a firmware routine', () => {
    const file = crossingFile(2);
    expect(() => hush(file.bytes, { level: only({ dockSpeed: 150 }) }, sim())).toThrow(/dockSpeed/);
    expect(() => hush(file.bytes, { level: only({ zVelocity: 5 }) }, sim())).toThrow(/zVelocity/);
    expect(() => hush(file.bytes, { level: only({ dockSpeed: 170, zVelocity: 10 }) }, sim())).not.toThrow();
  });
});

describe('hush with the real simulator', () => {
  it('plans, rewrites and reports a synthetic U1 file end to end', () => {
    const file = richFile();
    const result = hush(file.bytes, { level: 'night' });
    expect(result.before.layers).toHaveLength(4);
    expect(result.after.layers).toHaveLength(4);
    expect(result.report.after.time).toBeGreaterThan(result.report.before.time);
    expect(result.report.layers.map((l) => l.level)).toEqual(['night', 'night', 'night', 'night']);
    expect(result.after.total.peakVelocity).toBeLessThanOrEqual(result.before.total.peakVelocity);
    const quietLayers = [true, true, true, true];
    expect(checkInvariants(file.bytes, result.output, { index: result.before.index, quietLayers }).violations).toEqual([]);
    expect(text(unhush(result.output))).toBe(file.text);
  });

  it('counts only the moves it controls in quietControlled, under the caps, and explains every move left above them', () => {
    const file = richFile();
    for (const level of ['evening', 'night', 'silent'] as const) {
      const result = hush(file.bytes, { level });
      const { policy, quietControlled, aboveCaps } = result.report;
      expect(quietControlled).not.toBeNull();
      const after = quietControlled!.after;
      expect(after.peakVelocity).toBeLessThanOrEqual(Math.max(policy.travelSpeed!, policy.printSpeed!) * (1 + 1e-6));
      expect(after.peakAccel).toBeLessThanOrEqual(policy.accel! * (1 + 1e-6));
      expect(after.zPeakVelocity).toBeLessThanOrEqual(policy.zVelocity! * (1 + 1e-6));
      expect(after.zPeakAccel).toBeLessThanOrEqual(policy.zAccel! * (1 + 1e-6));
      expect(quietControlled!.before.peakVelocity).toBeGreaterThan(after.peakVelocity);
      // Every T<n> here is a first use, so the dock moves and the purge-and-wipe both show.
      expect(aboveCaps.map((g) => g.reason)).not.toContain('other');
      expect(aboveCaps.map((g) => g.reason)).toContain('first-use-wipe');
      for (const group of aboveCaps) {
        expect(group.moves).toBeGreaterThan(0);
        expect(group.seconds).toBeGreaterThan(0);
        expect(group.note.length).toBeGreaterThan(20);
      }
      // The whole-print figures still count everything the printer does.
      expect(result.report.after.stats.peakAccel).toBeGreaterThan(after.peakAccel);
    }
  });

  it('writes the predicted progress and estimate into the file, and unhush gives the sliced ones back', () => {
    const estimate = '; estimated printing time (normal mode) = 18m 31s';
    const first = '; estimated first layer printing time (normal mode) = 18s';
    const file = richFile({
      start: [...START_BLOCK.slice(0, START_BLOCK.indexOf(';TYPE:Custom')), 'M73 P0 R18', ...START_BLOCK.slice(START_BLOCK.indexOf(';TYPE:Custom'))],
      end: [...END_BLOCK.slice(0, END_BLOCK.indexOf('PRINT_END')), 'M73 P97 R1', 'PRINT_END', 'M73 P100 R0', estimate, first, ...END_BLOCK.slice(END_BLOCK.indexOf('PRINT_END') + 1)],
    });
    const result = hush(file.bytes, { level: 'night' });
    const out = lines(result.output);
    const total = result.report.after.time;
    expect(out).toContain(`M73 P0 R${Math.round(total / 60)} ; hush R=18`);
    expect(out.some((l) => /^M73 P\d+ R\d+ ; hush P=97 R=1$/.test(l))).toBe(true);
    expect(out).toContain('M73 P100 R0');
    const seconds = Math.floor(total);
    const dhms = seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds}s`;
    expect(out).toContain(`; estimated printing time (normal mode) = ${dhms}`);
    expect(out).not.toContain(estimate);
    expect(readHushHeader(result.output)?.lines).toContain('sliced_print_time=18m 31s');
    expect(out).toContain(first);
    const quietLayers = [true, true, true, true];
    expect(checkInvariants(file.bytes, result.output, { index: result.before.index, quietLayers }).violations).toEqual([]);
    expect(text(unhush(result.output))).toBe(file.text);
  });

  it('follows quiet hours with real layer times', () => {
    const file = richFile();
    const first = hush(file.bytes, { level: 'silent', startAt: ist(21, 0), utcOffsetMinutes: IST });
    const layers = first.before.layers;
    // A window that opens half-way through the third layer of the sliced print.
    const third = layers[2] as (typeof layers)[number];
    const opens = ist(21, 0) + (third.startTime + third.stats.time / 2) * 1000;
    const hhmm = (ms: number): string => {
      const d = new Date(ms + IST * 60_000);
      return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
    };
    const window = { start: hhmm(opens + 60_000), end: hhmm(opens + 6 * 3600_000) };
    const result = hush(file.bytes, { level: 'silent', startAt: ist(21, 0), utcOffsetMinutes: IST, quietHours: [window], marginMinutes: 0 });
    const levels = result.report.layers.map((l) => l.level);
    expect(levels[0]).toBe('normal');
    expect(levels[levels.length - 1]).toBe('silent');
    expect(result.report.switches).toHaveLength(1);
    const quietLayers = levels.map((l) => l !== 'normal');
    expect(checkInvariants(file.bytes, result.output, { index: result.before.index, quietLayers }).violations).toEqual([]);
    expect(text(unhush(result.output))).toBe(file.text);
  });
});
