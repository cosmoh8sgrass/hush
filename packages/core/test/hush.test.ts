import { describe, expect, it } from 'vitest';
import { HushError } from '../src/errors.js';
import { hush } from '../src/hush.js';
import { LEVELS } from '../src/levels.js';
import { checkInvariants } from '../src/invariants.js';
import { readHushHeader, unhush } from '../src/unhush.js';
import type { HushOptions, HushResult } from '../src/types.js';
import { COVER_LINE, END_BLOCK, START_BLOCK, crossingFile, endBlock, fakeSim, fixture, layer, lines, only, richFile, text } from './fixtures.js';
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
  it('keeps the requested level when it is already fast enough', () => {
    const file = crossingFile(4);
    const deps = sim();
    // Silent: 300 + 4 x 2500 + 20 s = 172 minutes.
    const result = hush(file.bytes, { level: 'silent', ...at9pm, finishBy: ist(21, 0) + 180 * 60_000 }, deps);
    expect(result.report.finishBy).toEqual({
      requested: ist(21, 0) + 180 * 60_000,
      met: true,
      levelUsed: 'silent',
      note: 'Silent finishes at 23:52 on Monday, 8 minutes before the finish-by time.',
    });
    expect(result.report.policy.id).toBe('silent');
    expect(deps.runs()).toBe(2);
  });

  it('steps towards Evening until the print finishes in time', () => {
    const file = crossingFile(4);
    // Silent 10320 s, Night 300 + 4 x 1500 + 20 = 6320 s; the limit is 7200 s.
    const result = hush(file.bytes, { level: 'silent', ...at9pm, finishBy: ist(23, 0) }, sim());
    expect(result.report.finishBy).toEqual({
      requested: ist(23, 0),
      met: true,
      levelUsed: 'night',
      note: 'Silent would finish 52 minutes after the finish-by time, so the quiet layers use Night, which finishes at 22:45 on Monday, 14 minutes before it.',
    });
    expect(result.report.policy.id).toBe('night');
    expect(result.report.layers.every((l) => l.level === 'night')).toBe(true);
    expect(result.report.after.time).toBeCloseTo(6320, 6);
    expectSafe(file, result);
  });

  it('names every level it had to pass over', () => {
    const file = crossingFile(4);
    // Silent 10320 s, Night 6320 s, Evening 4320 s; the limit is 5400 s.
    const result = hush(file.bytes, { level: 'silent', ...at9pm, finishBy: ist(22, 30) }, sim());
    expect(result.report.finishBy).toEqual({
      requested: ist(22, 30),
      met: true,
      levelUsed: 'evening',
      note: 'Silent would finish 82 minutes after the finish-by time and Night 16 minutes after it, so the quiet layers use Evening, which finishes at 22:12 on Monday, 18 minutes before it.',
    });
    // Silent does not switch the fan off for PLA, but Evening was used and has no fan cap to warn about.
    expect(result.report.warnings).toEqual([]);
  });

  it('uses Evening and states the shortfall in minutes when no level is fast enough', () => {
    const file = crossingFile(4);
    // Evening: 300 + 4 x 1000 + 20 = 4320 s; the limit is 4200 s.
    const result = hush(file.bytes, { level: 'silent', ...at9pm, finishBy: ist(22, 10) }, sim());
    expect(result.report.finishBy).toEqual({
      requested: ist(22, 10),
      met: false,
      levelUsed: 'evening',
      note: 'No quiet level finishes in time. Evening, the fastest, was used and finishes at 22:12 on Monday, 2 minutes after the finish-by time.',
    });
    expect(result.report.policy.id).toBe('evening');
    expect(result.report.after.time).toBeCloseTo(4320, 6);
    expectSafe(file, result);
  });

  it('says so when even the sliced print would be late', () => {
    const file = crossingFile(4);
    // As sliced: 300 + 4 x 600 + 20 = 2720 s; the limit is 2400 s.
    const result = hush(file.bytes, { level: 'night', ...at9pm, finishBy: ist(21, 40) }, sim());
    expect(result.report.finishBy?.met).toBe(false);
    expect(result.report.finishBy?.levelUsed).toBe('evening');
    expect(result.report.finishBy?.note).toBe(
      'No quiet level finishes in time. Evening, the fastest, was used and finishes at 22:12 on Monday, 32 minutes after the finish-by time. The print as sliced would already finish 6 minutes after it.',
    );
  });

  it('does not search other levels for a custom policy', () => {
    const file = crossingFile(4);
    const slow = { ...only({ travelSpeed: 100 }), id: 'library', label: 'Library' };
    // 300 + 4 x 3000 + 20 = 12320 s, which is 145 minutes and 20 seconds past 22:00; a miss is rounded up.
    const result = hush(file.bytes, { level: slow, ...at9pm, finishBy: ist(22, 0) }, sim());
    expect(result.report.finishBy?.met).toBe(false);
    expect(result.report.finishBy?.levelUsed).toBe('library');
    expect(result.report.finishBy?.note).toMatch(/^Library finishes at 00:25 on Tuesday, 146 minutes after the finish-by time\. Hush does not try other levels for a custom policy\.$/);
  });

  it('searches with the quiet hours applied, so only the quiet layers count against the deadline', () => {
    const file = crossingFile(12);
    // With 22:00 to 07:00 and a 10-minute margin, layers 4 to 11 are quiet.
    // Silent: 300 + 2400 + 8 x 2500 + 20 = 22720 s (03:18). Night: 14720 s (01:05). Evening: 10720 s (23:58).
    const options: HushOptions = { level: 'silent', ...at9pm, quietHours: [{ start: '22:00', end: '07:00' }] };
    const night = hush(file.bytes, { ...options, finishBy: ist(1, 30, 22) }, sim());
    expect(night.report.finishBy).toMatchObject({ met: true, levelUsed: 'night' });
    expect(night.report.after.time).toBeCloseTo(14720, 6);
    expect(night.report.layers.map((l) => l.level)).toEqual(['normal', 'normal', 'normal', 'normal', ...new Array<string>(8).fill('night')]);
    expectSafe(file, night);
    const silent = hush(file.bytes, { ...options, finishBy: ist(3, 30, 22) }, sim());
    expect(silent.report.finishBy).toMatchObject({ met: true, levelUsed: 'silent' });
    const evening = hush(file.bytes, { ...options, finishBy: ist(0, 0, 22) }, sim());
    expect(evening.report.finishBy).toMatchObject({ met: true, levelUsed: 'evening' });
    const late = hush(file.bytes, { ...options, finishBy: ist(23, 30) }, sim());
    expect(late.report.finishBy).toMatchObject({ met: false, levelUsed: 'evening' });
    expect(late.report.finishBy?.note).toContain('29 minutes after the finish-by time');
  });

  it('reports against the deadline even when nothing is quiet', () => {
    const file = crossingFile(4);
    const result = hush(file.bytes, { level: 'night', ...at9pm, quietHours: [{ start: '02:00', end: '05:00' }], finishBy: ist(22, 0) }, sim());
    expect(result.report.finishBy).toEqual({
      requested: ist(22, 0),
      met: true,
      levelUsed: 'normal',
      note: 'Nothing was changed. The print finishes at 21:45 on Monday, 14 minutes before the finish-by time.',
    });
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
