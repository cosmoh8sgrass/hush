import { describe, expect, it } from 'vitest';
import { checkInvariants } from '../src/invariants.js';
import { LEVELS } from '../src/levels.js';
import { rewrite } from '../src/rewrite.js';
import type { LayerLevel } from '../src/types.js';
import { COVER_LINE, END_BLOCK, START_BLOCK, bytes, fixture, layer, only, richFile, text } from './fixtures.js';
import type { Fixture, FixtureOptions } from './fixtures.js';

function hushed(file: Fixture, pick: (i: number) => boolean = () => true, policy = LEVELS.night): string {
  const levels: LayerLevel[] = file.index.layers.map((_, i) => (pick(i) ? policy : null));
  return text(rewrite(file.bytes, file.index, levels).output);
}

/** Replace the first occurrence of `from`, which must be there. */
function swap(source: string, from: string, to: string): string {
  const at = source.indexOf(from);
  if (at < 0) throw new Error(`the rewritten fixture has no "${from}"`);
  return source.slice(0, at) + to + source.slice(at + from.length);
}

function codes(file: Fixture, broken: string, withIndex = false): string[] {
  const report = checkInvariants(file.bytes, bytes(broken), withIndex ? { index: file.index } : {});
  expect(report.ok).toBe(false);
  return report.violations.map((v) => v.code);
}

describe('checkInvariants accepts what the rewriter writes', () => {
  const shapes: Array<[string, FixtureOptions]> = [
    ['LF', {}],
    ['CRLF', { eol: '\r\n' }],
    ['no final line ending', { finalNewline: false }],
    ['a last layer that runs to the end', { lastLayerToEnd: true }],
    ['a top cover', { start: [...START_BLOCK, COVER_LINE] }],
  ];
  const policies = [LEVELS.evening, LEVELS.night, LEVELS.silent, only({ partFanMax: 0.3, auxFanMax: 0, travelSpeed: 50, printSpeed: 30, accel: 500 }), only({ travelSpeed: 200, printSpeed: 140, accel: 3000, avoidSpeeds: [{ from: 60, to: 180 }] })];
  const plans: Array<(i: number) => boolean> = [() => true, (i) => i < 2, (i) => i >= 2, (i) => i % 2 === 1];

  for (const [shape, options] of shapes) {
    it(`for a file with ${shape}, at every level and plan, with and without the layer index`, () => {
      const file = richFile(options);
      for (const policy of policies) {
        for (const pick of plans) {
          for (const protectSurface of [true, false]) {
            const levels: LayerLevel[] = file.index.layers.map((_, i) => (pick(i) ? policy : null));
            const { output } = rewrite(file.bytes, file.index, levels, { protectSurface });
            const plain = checkInvariants(file.bytes, output);
            expect(plain.violations).toEqual([]);
            expect(plain.ok).toBe(true);
            expect(checkInvariants(file.bytes, output, { index: file.index }).violations).toEqual([]);
            const quietLayers = file.index.layers.map((_, i) => pick(i));
            expect(checkInvariants(file.bytes, output, { index: file.index, quietLayers }).violations).toEqual([]);
            expect(plain.checked.changedLines).toBeGreaterThan(0);
            expect(plain.checked.insertedLines).toBeGreaterThan(0);
          }
        }
      }
    });
  }

  it('accepts a file compared with itself', () => {
    const file = richFile();
    const report = checkInvariants(file.bytes, file.bytes);
    expect(report.ok).toBe(true);
    expect(report.checked.changedLines).toBe(0);
    expect(report.checked.motionLines).toBeGreaterThan(20);
  });

  it('a retract that names the current X/Y, which the firmware runs as extrude-only, with the sliced corner speed', () => {
    const wipe = fixture([
      layer(0.2, [';TYPE:Inner wall', 'G1 X60 Y60 F6000', 'G1 X100 Y60 E1.5 F6000', ';WIPE_START', 'G1 X100 Y60 E-.0002', 'G1 X98 Y60 E-.2', ';WIPE_END', 'G1 X20 Y20 F30000']),
    ]);
    const out = text(rewrite(wipe.bytes, wipe.index, [only({ accel: 2500 })]).output);
    expect(out).toMatch(/G1 X100 Y60 E-\.0002\r?\nSET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=4 ; hush\+/);
    expect(checkInvariants(wipe.bytes, bytes(out)).violations).toEqual([]);
  });
});

describe('checkInvariants catches a broken rewrite', () => {
  const file = richFile();
  const good = hushed(file);

  it('a coordinate changed on a line that carries a mark', () => {
    expect(codes(file, swap(good, 'G1 X60 Y60 F12000 ; hush F=30000', 'G1 X61 Y60 F12000 ; hush F=30000'))).toContain('not-restorable');
  });

  it('a coordinate changed on a line without a mark', () => {
    expect(codes(file, swap(good, 'G1 X100 Y100 E1.5', 'G1 X100 Y101 E1.5'))).toContain('unmarked-change');
  });

  it('an extrusion amount changed', () => {
    expect(codes(file, swap(good, 'G1 X160 Y150 E.4 F8400 ; hush F=9000', 'G1 X160 Y150 E.5 F8400 ; hush F=9000'))).toContain('not-restorable');
    expect(codes(file, swap(good, 'G1 E-.6 F1800', 'G1 E-.7 F1800'))).toContain('unmarked-change');
  });

  it('a feed rate raised above the sliced one', () => {
    const found = codes(file, swap(good, 'G1 X60 Y60 F12000 ; hush F=30000', 'G1 X60 Y60 F31000 ; hush F=30000'));
    expect(found).toContain('value-raised');
    expect(found).toContain('feed-raised');
  });

  it('a feed rate the firmware would reject', () => {
    expect(codes(file, swap(good, 'G1 X60 Y60 F12000 ; hush F=30000', 'G1 X60 Y60 F0 ; hush F=30000'))).toContain('value-invalid');
  });

  it('a line removed', () => {
    const found = codes(file, swap(good, 'G1 X100 Y100 E1.5\n', ''));
    expect(found.some((c) => c === 'unmarked-change' || c === 'sequence' || c === 'line-missing')).toBe(true);
    expect(codes(file, good.slice(0, good.lastIndexOf('; CONFIG_BLOCK_END')))).toContain('line-missing');
  });

  it('a line added without a mark', () => {
    expect(codes(file, swap(good, 'G1 X100 Y100 E1.5\n', 'G1 X100 Y100 E1.5\nG1 X5 Y5\n'))).toContain('unmarked-change');
    expect(codes(file, `${good}G1 X5 Y5\n`)).toContain('line-added');
  });

  it('an added line that is not one of the few commands Hush may add', () => {
    expect(codes(file, swap(good, 'G1 X100 Y100 E1.5\n', 'G1 X100 Y100 E1.5\nG1 X5 Y5 ; hush+\n'))).toContain('forbidden-insert');
    expect(codes(file, swap(good, 'G1 X100 Y100 E1.5\n', 'G1 X100 Y100 E1.5\nM104 S0 ; hush+\n'))).toContain('forbidden-insert');
    expect(codes(file, swap(good, 'G1 X100 Y100 E1.5\n', 'G1 X100 Y100 E1.5\nSET_VELOCITY_LIMIT ACCEL=0 ; hush+\n'))).toContain('forbidden-insert');
  });

  it('a changed feed rate on an extrude-only move', () => {
    expect(codes(file, swap(good, 'G1 E.8 F1800', 'G1 E.8 F900 ; hush F=1800'))).toContain('extrude-only-feed-changed');
  });

  it('a Z-only move left running at the capped travel feed rate', () => {
    expect(codes(file, swap(good, 'G1 Z0.2 F30000 ; hush F+', 'G1 Z0.2'))).toContain('z-feed-changed');
  });

  it('a wipe slowed down', () => {
    expect(codes(file, swap(good, 'G1 F14000;_WIPE', 'G1 F7000;_WIPE ; hush F=14000'))).toContain('wipe-feed-changed');
  });

  it('a record that does not state the sliced value', () => {
    expect(codes(file, swap(good, 'G1 X60 Y60 F12000 ; hush F=30000', 'G1 X60 Y60 F12000 ; hush F=29000'))).toContain('record-wrong');
  });

  it('an acceleration raised, on a slicer line or on an added one', () => {
    const line = 'SET_VELOCITY_LIMIT ACCEL=2500 ACCEL_TO_DECEL=1250 ; hush ACCEL=10000/5000';
    const raised = codes(file, swap(good, line, 'SET_VELOCITY_LIMIT ACCEL=12000 ACCEL_TO_DECEL=6000 ; hush ACCEL=10000/5000'));
    expect(raised).toContain('value-raised');
    expect(raised).toContain('accel-raised');
    expect(codes(file, swap(good, 'G1 X100 Y100 E1.5\n', 'SET_VELOCITY_LIMIT ACCEL=20000 ; hush+\nG1 X100 Y100 E1.5\n'))).toContain('accel-raised');
  });

  it('a changed ratio of ACCEL_TO_DECEL to ACCEL', () => {
    const line = 'SET_VELOCITY_LIMIT ACCEL=2500 ACCEL_TO_DECEL=1250 ; hush ACCEL=10000/5000';
    expect(codes(file, swap(good, line, 'SET_VELOCITY_LIMIT ACCEL=2500 ACCEL_TO_DECEL=2000 ; hush ACCEL=10000/5000'))).toContain('accel-ratio-changed');
  });

  it('a dock speed cap that is not lifted straight after the tool change', () => {
    const found = codes(file, swap(good, 'SET_VELOCITY_LIMIT VELOCITY=500 ; hush+\n', ''));
    expect(found).toContain('dock-cap-not-lifted');
    expect(found).toContain('dock-cap-leaked');
  });

  it('a dock speed cap anywhere but in front of a tool change', () => {
    const moved = swap(good, 'G1 X100 Y100 E1.5\n', 'SET_VELOCITY_LIMIT VELOCITY=200 ; hush+\nG1 X100 Y100 E1.5\n');
    expect(codes(file, moved)).toContain('dock-cap-misplaced');
  });

  it('a limit that is still lowered after PRINT_END', () => {
    const at = good.lastIndexOf('SET_MAX_Z_ACCEL A=500 ; hush+\n');
    expect(at).toBeGreaterThan(0);
    const broken = good.slice(0, at) + good.slice(at + 'SET_MAX_Z_ACCEL A=500 ; hush+\n'.length);
    expect(codes(file, broken)).toContain('limit-not-restored');
  });

  it('a corner speed that is not handed back where the quiet stretch ends', () => {
    const half = hushed(file, (i) => i < 2);
    expect(codes(file, swap(half, 'SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=8 ; hush+\n', ''))).toContain('limit-not-restored');
  });

  it('a limit raised above what the sliced file has', () => {
    expect(codes(file, swap(good, 'G1 X100 Y100 E1.5\n', 'SET_MAX_Z_ACCEL A=900 ; hush+\nG1 X100 Y100 E1.5\n'))).toContain('limit-raised');
    expect(codes(file, swap(good, 'G1 X100 Y100 E1.5\n', 'SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=20 ; hush+\nG1 X100 Y100 E1.5\n'))).toContain('limit-raised');
  });

  it('a fan raised', () => {
    const found = codes(file, swap(good, 'M106 P2 S127 ; hush S=178', 'M106 P2 S200 ; hush S=178'));
    expect(found).toContain('value-raised');
    expect(found).toContain('fan-raised');
  });

  describe('around the top cover', () => {
    const covered = richFile({ start: [...START_BLOCK, COVER_LINE] });
    const half = hushed(covered, (i) => i < 2);
    const slow = COVER_LINE.replace('0.6', '0.3');

    it('its fan left slow after the quiet layers', () => {
      const quietLayers = covered.index.layers.map((_, i) => i < 2);
      const against = (output: string): string[] => checkInvariants(covered.bytes, bytes(output), { index: covered.index, quietLayers }).violations.map((v) => v.code);
      expect(against(half)).toEqual([]);
      expect(against(swap(half, `${COVER_LINE} ; hush+\n`, ''))).toContain('limit-not-restored');
    });

    it('its fan raised', () => {
      expect(codes(covered, swap(half, `${slow} ; hush+`, `${COVER_LINE.replace('0.6', '0.9')} ; hush+`))).toContain('forbidden-insert');
    });

    it('a temperature limit changed along with the fan', () => {
      expect(codes(covered, swap(half, `${slow} ; hush+`, `${slow.replace('ALARM_TEMP=48', 'ALARM_TEMP=60')} ; hush+`))).toContain('forbidden-insert');
      const inside = fixture([layer(0.2, [COVER_LINE, 'G1 X60 Y60 F6000'])]);
      const good2 = hushed(inside);
      expect(codes(inside, swap(good2, 'ALARM_TEMP=48', 'ALARM_TEMP=60'))).toContain('not-restorable');
    });

    it('its fan lowered where the firmware may not turn it back up, or while it heats the chamber', () => {
      for (const line of [`${COVER_LINE} DYNAMIC_FAN_CONTROL=0`, 'SET_PURIFIER_MODE MODE=3 DESIRE_TEMP=45 FAN_SPEED=0.6']) {
        const fixed = richFile({ start: [...START_BLOCK, line] });
        const broken = swap(hushed(fixed), 'SET_MAX_Z_ACCEL', `${line.replace('0.6', '0.3')} ; hush+\nSET_MAX_Z_ACCEL`);
        expect(codes(fixed, broken)).toContain('forbidden-insert');
      }
    });
  });

  describe('around the chamber light', () => {
    const lit = richFile({ start: [...START_BLOCK, 'TIMELAPSE_START'] });
    const quietLayers = lit.index.layers.map((_, i) => i < 2);
    const half = text(rewrite(lit.bytes, lit.index, lit.index.layers.map((_, i) => (i < 2 ? LEVELS.night : null)), { lightOff: true }).output);
    const against = (output: string): string[] => checkInvariants(lit.bytes, bytes(output), { index: lit.index, quietLayers }).violations.map((v) => v.code);

    it('left off after the quiet layers', () => {
      expect(against(half)).toEqual([]);
      expect(against(swap(half, 'SET_LED LED=cavity_led WHITE=1 ; hush+\n', ''))).toContain('limit-not-restored');
    });

    it('switched on where the sliced file has not, or another light', () => {
      const dark = hushed(file);
      expect(codes(file, swap(dark, 'SET_MAX_Z_ACCEL', 'SET_LED LED=cavity_led WHITE=1 ; hush+\nSET_MAX_Z_ACCEL'))).toContain('forbidden-insert');
      expect(against(swap(half, 'SET_LED LED=cavity_led WHITE=0 ; hush+', 'SET_LED LED=other WHITE=0 ; hush+'))).toContain('forbidden-insert');
    });
  });

  it('a changed line ending', () => {
    const crlf = richFile({ eol: '\r\n' });
    const out = hushed(crlf);
    expect(codes(crlf, swap(out, 'G1 X100 Y100 E1.5\r\n', 'G1 X100 Y100 E1.5\n'))).toContain('line-ending-changed');
  });

  it('a change before the first layer', () => {
    expect(codes(file, swap(good, 'G1 X30 Y30 F30000\n', 'G1 X30 Y30 F12000 ; hush F=30000\n'))).toContain('changed-outside-layers');
    expect(codes(file, swap(good, 'G28\n', 'G28\nSET_MAX_Z_ACCEL A=200 ; hush+\n'))).toContain('changed-outside-layers');
  });

  it('a change after a last layer that is not quiet, which only the plan can tell', () => {
    const half = hushed(file, (i) => i < 2);
    const broken = swap(half, 'M106 P2 S0\nPRINT_END', 'M106 P2 S0\nSET_MAX_Z_ACCEL A=400 ; hush+\nSET_MAX_Z_ACCEL A=500 ; hush+\nPRINT_END');
    expect(checkInvariants(file.bytes, bytes(broken)).ok).toBe(true);
    expect(checkInvariants(file.bytes, bytes(broken), { index: file.index }).ok).toBe(true);
    const report = checkInvariants(file.bytes, bytes(broken), { index: file.index, quietLayers: [true, true, false, false] });
    expect(report.violations.map((v) => v.code)).toContain('changed-outside-layers');
  });

  it('an end block changed in a file with no PRINT_END to end the quiet stretch', () => {
    const plain = richFile({ end: END_BLOCK.filter((l) => l !== 'PRINT_END') });
    const out = hushed(plain);
    const broken = swap(out, 'M106 P2 S0\n', 'M106 P2 S0\nSET_MAX_Z_ACCEL A=400 ; hush+\nSET_MAX_Z_ACCEL A=500 ; hush+\n');
    expect(codes(plain, broken, true)).toContain('changed-outside-layers');
  });

  it('a dock cap in the end block that is not right before PRINT_END', () => {
    const broken = swap(good, 'SET_VELOCITY_LIMIT VELOCITY=200 ; hush+\nPRINT_END', 'PRINT_END');
    expect(codes(file, swap(broken, 'M106 S0\n', 'SET_VELOCITY_LIMIT VELOCITY=200 ; hush+\nM106 S0\n'))).toContain('dock-cap-misplaced');
  });

  it('a wipe whose corner speed was not lowered along with the acceleration', () => {
    const wipe = fixture([
      layer(0.2, [';TYPE:Inner wall', 'G1 X60 Y60 F6000', 'G1 X100 Y60 E1.5 F6000', ';WIPE_START', 'G1 X98 Y60 E-.2', ';WIPE_END', 'G1 X20 Y20 F30000']),
    ]);
    const out = text(rewrite(wipe.bytes, wipe.index, [only({ accel: 2500 })]).output);
    expect(checkInvariants(wipe.bytes, bytes(out)).violations).toEqual([]);
    expect(codes(wipe, swap(out, 'SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=4 ; hush+\n', ''))).toContain('corner-faster');
  });

  describe('against the plan', () => {
    const quietLayers = [true, true, false, false];
    const half = hushed(file, (i) => i < 2);
    const planCodes = (broken: string): string[] => {
      const report = checkInvariants(file.bytes, bytes(broken), { index: file.index, quietLayers });
      expect(report.ok).toBe(false);
      return report.violations.map((v) => v.code);
    };

    it('accepts the rewrite it was made from', () => {
      expect(checkInvariants(file.bytes, bytes(half), { index: file.index, quietLayers }).violations).toEqual([]);
    });

    it('a sliced layer that inherits a slower feed rate because the sliced one was not re-stated', () => {
      const small = fixture([layer(0.2, ['G1 X60 Y60 F30000']), layer(0.4, ['G1 X90 Y90', 'G1 X20 Y20 F6000'])]);
      const out = text(rewrite(small.bytes, small.index, [only({ travelSpeed: 200 }), null]).output);
      // Lower than sliced, so only the plan can tell that it is wrong.
      const broken = bytes(swap(out, 'G1 F30000 ; hush+\n', 'G1 F20000 ; hush+\n'));
      expect(checkInvariants(small.bytes, broken, { index: small.index }).ok).toBe(true);
      const report = checkInvariants(small.bytes, broken, { index: small.index, quietLayers: [true, false] });
      expect(report.violations.map((v) => v.code)).toContain('limit-not-restored');
    });

    it('a sliced layer left at the capped acceleration', () => {
      const broken = swap(half, 'SET_VELOCITY_LIMIT ACCEL=8000 ; hush+\n', '');
      expect(checkInvariants(file.bytes, bytes(broken), { index: file.index }).ok).toBe(true);
      expect(planCodes(broken)).toContain('limit-not-restored');
    });

    it('a line changed in a layer that is not quiet', () => {
      const broken = swap(half, 'G1 X156 Y150 F30000', 'G1 X156 Y150 F12000 ; hush F=30000');
      expect(checkInvariants(file.bytes, bytes(broken), { index: file.index }).ok).toBe(true);
      expect(planCodes(broken)).toContain('changed-in-sliced-layer');
    });

    it('a line added in a layer that is not quiet', () => {
      const third = half.lastIndexOf('G1 X66 Y60 F30000');
      const broken = `${half.slice(0, third)}SET_MAX_Z_ACCEL A=100 ; hush+\nSET_MAX_Z_ACCEL A=500 ; hush+\n${half.slice(third)}`;
      expect(planCodes(broken)).toContain('added-in-sliced-layer');
    });
  });

  it('a change after the lines that put the limits back after PRINT_END', () => {
    expect(codes(file, swap(good, '; EXECUTABLE_BLOCK_END\n', '; EXECUTABLE_BLOCK_END\nSET_MAX_Z_ACCEL A=200 ; hush+\n'))).toContain('changed-after-print-end');
    expect(codes(file, swap(good, '\nPRINT_END\n', '\nPRINT_END ; hush X=1\n'))).toContain('changed-after-print-end');
  });

  it('a progress line given a value that is not a progress reading, or changed without a record', () => {
    const progress = fixture([layer(0.2, ['M73 P10 R5', 'G1 X60 Y60 F30000'])]);
    const out = text(rewrite(progress.bytes, progress.index, [LEVELS.night]).output);
    expect(checkInvariants(progress.bytes, bytes(swap(out, 'M73 P10 R5', 'M73 P15 R9 ; hush P=10 R=5'))).violations).toEqual([]);
    expect(codes(progress, swap(out, 'M73 P10 R5', 'M73 P150 R9 ; hush P=10 R=5'))).toContain('value-invalid');
    expect(codes(progress, swap(out, 'M73 P10 R5', 'M73 P15 R9'))).toContain('unmarked-change');
    expect(codes(progress, swap(out, 'M73 P10 R5', 'M73 P15 R9 ; hush P=11 R=5'))).toContain('record-wrong');
  });

  it('an estimate comment changed when the header does not keep its sliced value', () => {
    const estimate = '; estimated printing time (normal mode) = 18m 31s';
    const timed = fixture([layer(0.2, ['G1 X60 Y60 F30000'])], { end: [...END_BLOCK, estimate] });
    const out = text(rewrite(timed.bytes, timed.index, [LEVELS.night]).output);
    expect(out).toContain('; hush: sliced_print_time=18m 31s\n');
    const changed = swap(out, estimate, '; estimated printing time (normal mode) = 25m 2s');
    expect(checkInvariants(timed.bytes, bytes(changed)).violations).toEqual([]);
    expect(codes(timed, swap(changed, '; hush: sliced_print_time=18m 31s\n', ''))).toContain('field-changed');
    expect(codes(timed, swap(out, estimate, '; estimated printing time (normal mode) = soon'))).toContain('field-changed');
  });

  it('a changed temperature, tool or comment', () => {
    expect(codes(file, swap(good, 'M104 S220', 'M104 S200 ; hush S=220'))).toContain('forbidden-change');
    expect(codes(file, swap(good, ';Z:0.2', ';Z:0.3 ; hush Z=0.2'))).toContain('forbidden-change');
    expect(codes(file, swap(good, '\nT1\n', '\nT2 ; hush T=1\n'))).toContain('sequence');
  });

  it('a header line in the middle of the G-code', () => {
    expect(codes(file, swap(good, 'G1 X100 Y100 E1.5\n', 'G1 X100 Y100 E1.5\n; hush: version=9\n'))).toContain('header-misplaced');
  });

  it('reports the line of the original file and stops listing after 100 violations', () => {
    const report = checkInvariants(file.bytes, bytes(swap(good, 'G1 X60 Y60 F12000 ; hush F=30000', 'G1 X60 Y60 F31000 ; hush F=30000')));
    const line = file.text.split('\n').indexOf('G1 X60 Y60 F30000') + 1;
    expect(report.violations[0]?.line).toBe(line);
    const many = checkInvariants(file.bytes, bytes(good.replace(/ F12000 ; hush F=30000/g, ' F31000 ; hush F=30000').replace(/S127 ; hush S=178/g, 'S200 ; hush S=178')));
    expect(many.ok).toBe(false);
    expect(many.violations.length).toBeLessThanOrEqual(100);
  });
});
