import { describe, expect, it } from 'vitest';
import { LEVELS } from '../src/levels.js';
import { rewrite } from '../src/rewrite.js';
import { readHushHeader } from '../src/unhush.js';
import type { LayerLevel, QuietPolicy } from '../src/types.js';
import { COVER_LINE, END_BLOCK, START_BLOCK, fixture, layer, lines, only, text } from './fixtures.js';
import type { Fixture } from './fixtures.js';

const night = LEVELS.night;

/** Rewrite with every layer at `policy` and return the output lines, without the header block. */
function quiet(file: Fixture, policy: QuietPolicy, options: { protectSurface?: boolean } = {}): string[] {
  const levels = file.index.layers.map(() => policy);
  return body(rewrite(file.bytes, file.index, levels, options).output);
}

function body(output: Uint8Array): string[] {
  return lines(output).filter((l) => !l.startsWith('; hush:'));
}

/** The output lines that replace `count` source lines starting at the first one equal to `first`. */
function after(out: string[], first: string, count = 1): string[] {
  const at = out.findIndex((l) => l === first || l.startsWith(`${first} ; hush`));
  if (at < 0) throw new Error(`line not found: ${first}`);
  return out.slice(at, at + count);
}

describe('feed rates', () => {
  const caps = only({ travelSpeed: 200, printSpeed: 140 });

  it('caps a travel move that carries its own F and records the sliced value', () => {
    const file = fixture([layer(0.2, ['G1 X60 Y60 F30000'])]);
    expect(quiet(file, caps)).toContain('G1 X60 Y60 F12000 ; hush F=30000');
  });

  it('caps a print move at the print speed, not the travel speed', () => {
    const file = fixture([layer(0.2, [';TYPE:Inner wall', 'G1 X60 Y60 F6000', 'G1 X100 Y60 E1.5 F15000'])]);
    expect(quiet(file, caps)).toContain('G1 X100 Y60 E1.5 F8400 ; hush F=15000');
  });

  it('caps an extruding arc like any other print move', () => {
    const file = fixture([layer(0.2, [';TYPE:Inner wall', 'G1 X60 Y60 F6000', 'G2 X70 Y70 I10 J0 E.6 F15000'])]);
    expect(quiet(file, caps)).toContain('G2 X70 Y70 I10 J0 E.6 F8400 ; hush F=15000');
  });

  it('leaves a feed rate at or below the cap byte for byte', () => {
    const file = fixture([layer(0.2, [';TYPE:Inner wall', 'G1 X60 Y60 F12000', 'G1 X100 Y60 E1.5 F8400', 'G1 X100 Y90 E1.2 F3000'])]);
    const out = quiet(file, caps);
    expect(out).toContain('G1 X60 Y60 F12000');
    expect(out).toContain('G1 X100 Y60 E1.5 F8400');
    expect(out).toContain('G1 X100 Y90 E1.2 F3000');
    expect(out.join('\n')).not.toContain('; hush');
  });

  it('rewrites a bare F line to what the moves that inherit it need', () => {
    const file = fixture([layer(0.2, [';TYPE:Inner wall', 'G1 X60 Y60 F6000', 'G1 F15000', 'G1 X100 Y60 E1.5', 'G1 X100 Y100 E1.5'])]);
    const out = quiet(file, caps);
    expect(after(out, 'G1 F8400 ; hush F=15000', 3)).toEqual(['G1 F8400 ; hush F=15000', 'G1 X100 Y60 E1.5', 'G1 X100 Y100 E1.5']);
  });

  it('never changes the feed rate of an extrude-only move, a Z-only move or their own F', () => {
    const file = fixture([
      layer(0.2, ['G1 E-.8 F2400', 'G1 Z.6 F30000', 'G1 X60 Y60 F30000', 'G1 Z.2 F30000', 'G1 E.8 F2400']),
    ]);
    const out = quiet(file, only({ travelSpeed: 10, printSpeed: 10 }));
    expect(out).toContain('G1 E-.8 F2400');
    expect(out).toContain('G1 Z.6 F30000');
    expect(out).toContain('G1 Z.2 F30000');
    expect(out).toContain('G1 E.8 F2400');
    expect(out).toContain('G1 X60 Y60 F600 ; hush F=30000');
  });

  it('gives a Z-only move its sliced feed rate back when it inherits from a capped travel move', () => {
    const file = fixture([layer(0.2, ['G1 X60 Y60 F30000', 'G1 Z.4'])]);
    expect(after(quiet(file, caps), 'G1 X60 Y60 F12000', 2)).toEqual(['G1 X60 Y60 F12000 ; hush F=30000', 'G1 Z.4 F30000 ; hush F+']);
  });

  it('gives a retract its sliced feed rate back when it inherits from a capped print move', () => {
    const file = fixture([layer(0.2, [';TYPE:Inner wall', 'G1 X60 Y60 F6000', 'G1 X100 Y60 E1.5 F15000', 'G1 E-.8'])]);
    expect(after(quiet(file, caps), 'G1 X100 Y60 E1.5 F8400', 2)).toEqual(['G1 X100 Y60 E1.5 F8400 ; hush F=15000', 'G1 E-.8 F15000 ; hush F+']);
  });

  it('adds an explicit F when a travel move inherits a feed rate that is fine for printing but too fast for it', () => {
    const file = fixture([layer(0.2, [';TYPE:Inner wall', 'G1 X60 Y60 F6000', 'G1 X100 Y60 E1.5 F8000', 'G1 X150 Y150', 'G1 X160 Y150 E.4'])]);
    const out = quiet(file, only({ travelSpeed: 100, printSpeed: 140 }));
    // 8000 mm/min is under the print cap (8400) and over the travel cap (6000).
    expect(after(out, 'G1 X100 Y60 E1.5 F8000', 3)).toEqual(['G1 X100 Y60 E1.5 F8000', 'G1 X150 Y150 F6000 ; hush F+', 'G1 X160 Y150 E.4 F8000 ; hush F+']);
  });

  it('treats a move that names X/Y but does not move as the extrude-only move it is', () => {
    const file = fixture([layer(0.2, [';TYPE:Inner wall', 'G1 X60 Y60 F6000', 'G1 X60 Y60 E.8 F9000'])]);
    expect(quiet(file, caps)).toContain('G1 X60 Y60 E.8 F9000');
  });

  it('counts the feed rates it lowered', () => {
    const file = fixture([layer(0.2, ['G1 X60 Y60 F30000', 'G1 Z.4', 'G1 X80 Y60 F30000'])]);
    const { edits } = rewrite(file.bytes, file.index, [caps]);
    expect(edits.feedRatesCapped).toBe(2);
    expect(edits.linesChanged).toBe(3);
    // Nothing is added: the end block stays quiet, and PRINT_END sets its own feed rate.
    expect(edits.linesInserted).toBe(0);
  });
});

describe('speeds to avoid', () => {
  // 120 to 180 mm/s, in a file 7200 to 10800.
  const steer = only({ avoidSpeeds: [{ from: 120, to: 180 }] });

  it('runs a print or travel move that would fall between them at the lower end, and no other', () => {
    const moves = ['G1 X60 Y60 F9000', ';TYPE:Inner wall', 'G1 X100 Y60 E1.5 F10799', 'G1 X100 Y90 E1.5 F10800', 'G1 X100 Y60 E1.5 F7200', 'G1 X90 Y60 E-.4 F9000', 'G1 Z.6 F9000'];
    const file = fixture([layer(0.2, moves)]);
    expect(after(quiet(file, steer), 'G1 X60 Y60 F7200', 7)).toEqual([
      'G1 X60 Y60 F7200 ; hush F=9000',
      ';TYPE:Inner wall',
      'G1 X100 Y60 E1.5 F7200 ; hush F=10799',
      'G1 X100 Y90 E1.5 F10800',
      'G1 X100 Y60 E1.5 F7200',
      // The speed of a wipe is also the speed of its retract, and Z has a motor of its own.
      'G1 X90 Y60 E-.4 F9000',
      'G1 Z.6 F9000',
    ]);
  });

  it('takes the limits first, so that a limit inside them does not hold the moves there', () => {
    const file = fixture([layer(0.2, ['G1 X60 Y60 F30000', ';TYPE:Inner wall', 'G1 F15000', 'G1 X100 Y60 E1.5'])]);
    const out = quiet(file, only({ travelSpeed: 200, printSpeed: 140, avoidSpeeds: [{ from: 120, to: 180 }] }));
    expect(out).toContain('G1 X60 Y60 F12000 ; hush F=30000');
    expect(after(out, 'G1 F7200', 2)).toEqual(['G1 F7200 ; hush F=15000', 'G1 X100 Y60 E1.5']);
  });

  it('leaves protected outer walls alone, says so in the header, and changes no other header', () => {
    const file = fixture([layer(0.2, [';TYPE:Outer wall', 'G1 X60 Y60 F6000', 'G1 X100 Y60 E1.5 F9000'])]);
    expect(quiet(file, steer, { protectSurface: true })).toContain('G1 X100 Y60 E1.5 F9000');
    const header = (policy: QuietPolicy) => text(rewrite(file.bytes, file.index, [policy]).output).split('\n').find((l) => l.startsWith('; hush: policy'));
    expect(header(steer)).toMatch(/ cover_fan=sliced avoid=120-180$/);
    expect(header(only({ accel: 500 }))).toMatch(/ cover_fan=sliced$/);
  });
});

describe('a file that never states an acceleration', () => {
  // Nothing resets it when a print starts (lava/printer.cfg max_accel is 20000).
  const start = START_BLOCK.filter((line) => !line.startsWith('SET_VELOCITY_LIMIT'));
  const file = fixture([layer(0.2, ['G1 X60 Y60 F30000']), layer(0.4, ['G1 X90 Y90 F30000'])], { start });

  it('is held to the limit in quiet layers, and then has no more than the firmware leaves', () => {
    const out = body(rewrite(file.bytes, file.index, [only({ accel: 2500 }), null]).output);
    expect(out.filter((line) => line.includes('ACCEL='))).toEqual(['SET_VELOCITY_LIMIT ACCEL=2500 ; hush+', 'SET_VELOCITY_LIMIT ACCEL=10000 ; hush+']);
    expect(out.indexOf('SET_VELOCITY_LIMIT ACCEL=2500 ; hush+')).toBeLessThan(out.indexOf('G1 X60 Y60 F30000'));
  });
});

describe('wipes', () => {
  const caps = only({ travelSpeed: 100, printSpeed: 100 });

  it('leaves the feed rate of a wipe move exactly as sliced, set on the move or on a bare F line', () => {
    const file = fixture([
      layer(0.2, [
        ';TYPE:Inner wall',
        'G1 X60 Y60 F6000',
        'G1 X100 Y60 E1.5 F6000',
        ';WIPE_START',
        'G1 F15000;_WIPE',
        'G1 X98 Y60 E-.2',
        'G1 X96 Y60 E-.2 F14000',
        ';WIPE_END',
      ]),
    ]);
    const out = quiet(file, caps);
    expect(after(out, ';WIPE_START', 5)).toEqual([';WIPE_START', 'G1 F15000;_WIPE', 'G1 X98 Y60 E-.2', 'G1 X96 Y60 E-.2 F14000', ';WIPE_END']);
  });

  it('restores the sliced feed rate on a wipe that inherits from a capped print move', () => {
    const file = fixture([layer(0.2, [';TYPE:Inner wall', 'G1 X60 Y60 F6000', 'G1 X100 Y60 E1.5 F15000', 'G1 X98 Y60 E-.2'])]);
    expect(after(quiet(file, caps), 'G1 X100 Y60 E1.5 F6000', 2)).toEqual(['G1 X100 Y60 E1.5 F6000 ; hush F=15000', 'G1 X98 Y60 E-.2 F15000 ; hush F+']);
  });
});

describe('boundaries between sliced and quiet layers', () => {
  const caps = only({ travelSpeed: 200 });

  it('re-states the sliced feed rate when a quiet stretch ends, so the next layer inherits what it was sliced with', () => {
    const file = fixture([layer(0.2, ['G1 X60 Y60 F30000']), layer(0.4, ['G1 X90 Y90'])]);
    const out = body(rewrite(file.bytes, file.index, [caps, null]).output);
    const second = out.lastIndexOf(';LAYER_CHANGE');
    expect(out.slice(second - 2, second + 1)).toEqual(['G1 X60 Y60 F12000 ; hush F=30000', 'G1 F30000 ; hush+', ';LAYER_CHANGE']);
    expect(out).toContain('G1 X90 Y90');
  });

  it('caps a move in a quiet layer that inherits its feed rate from the sliced layer before it', () => {
    const file = fixture([layer(0.2, ['G1 X60 Y60 F30000']), layer(0.4, ['G1 X90 Y90'])]);
    const out = body(rewrite(file.bytes, file.index, [null, caps]).output);
    expect(out).toContain('G1 X60 Y60 F30000');
    expect(out).toContain('G1 X90 Y90 F12000 ; hush F+');
  });

  it('copies a layer that is not quiet through byte for byte', () => {
    const middle = layer(0.4, ['SET_VELOCITY_LIMIT ACCEL=10000 ACCEL_TO_DECEL=5000', 'G1 X90 Y90 F30000', 'M106 P2 S200', 'T1', 'G1 Z.8']);
    const file = fixture([layer(0.2, ['G1 X60 Y60 F30000']), middle, layer(0.6, ['G1 X20 Y20 F30000'])]);
    const out = text(rewrite(file.bytes, file.index, [night, null, night]).output);
    expect(out).toContain(`${middle.join('\n')}\n`);
  });

  it('copies everything before the first layer through byte for byte, and the end block after a sliced last layer', () => {
    const file = fixture([layer(0.2, ['G1 X60 Y60 F30000', 'M106 P2 S200']), layer(0.4, ['G1 X90 Y90'])]);
    const result = rewrite(file.bytes, file.index, [night, null]);
    const withoutHeader = text(result.output).split('\n').filter((l) => !l.startsWith('; hush:')).join('\n');
    expect(withoutHeader.startsWith(`${START_BLOCK.join('\n')}\n`)).toBe(true);
    expect(withoutHeader.endsWith(`${END_BLOCK.join('\n')}\n`)).toBe(true);
    expect(result.endQuiet).toBe(false);
  });

  it('returns the source itself when no layer is quiet', () => {
    const file = fixture([layer(0.2, ['G1 X60 Y60 F30000'])]);
    expect(rewrite(file.bytes, file.index, [null]).output).toBe(file.bytes);
    expect(rewrite(file.bytes, file.index, [LEVELS.normal]).output).toBe(file.bytes);
  });

  it('refuses a file that already carries Hush marks', () => {
    const file = fixture([layer(0.2, ['G1 X60 Y60 F30000'])]);
    const once = rewrite(file.bytes, file.index, [night]).output;
    expect(() => rewrite(once, file.index, [night])).toThrow(/already carries Hush marks/);
  });

  it('refuses an index that belongs to a different file', () => {
    const file = fixture([layer(0.2, ['G1 X60 Y60 F30000'])]);
    const shifted = { layers: file.index.layers.map((l) => ({ ...l, byteStart: l.byteStart + 3 })) };
    expect(() => rewrite(file.bytes, shifted, [night])).toThrow(/does not line up/);
  });
});

describe('acceleration', () => {
  const caps = only({ accel: 2500 });

  it('lowers the slicer\'s SET_VELOCITY_LIMIT line and keeps the ACCEL_TO_DECEL ratio', () => {
    const file = fixture([layer(0.2, ['SET_VELOCITY_LIMIT ACCEL=10000 ACCEL_TO_DECEL=5000', 'G1 X60 Y60 F6000'])]);
    expect(quiet(file, caps)).toContain('SET_VELOCITY_LIMIT ACCEL=2500 ACCEL_TO_DECEL=1250 ; hush ACCEL=10000/5000');
  });

  it('keeps an uneven ratio too', () => {
    const file = fixture([layer(0.2, ['SET_VELOCITY_LIMIT ACCEL=6000 ACCEL_TO_DECEL=4200', 'G1 X60 Y60 F6000'])]);
    expect(quiet(file, caps)).toContain('SET_VELOCITY_LIMIT ACCEL=2500 ACCEL_TO_DECEL=1750 ; hush ACCEL=6000/4200');
  });

  it('only ever lowers: a slower acceleration line is left as it is', () => {
    const file = fixture([layer(0.2, ['SET_VELOCITY_LIMIT ACCEL=2000 ACCEL_TO_DECEL=1000', 'G1 X60 Y60 F6000', 'M204 S1500', 'G1 X70 Y60'])]);
    const out = quiet(file, caps);
    expect(out).toContain('SET_VELOCITY_LIMIT ACCEL=2000 ACCEL_TO_DECEL=1000');
    expect(out).toContain('M204 S1500');
    expect(out.join('\n')).not.toContain('; hush');
  });

  it('lowers M204 in its S form and in its P/T form', () => {
    const file = fixture([layer(0.2, ['M204 S10000', 'G1 X60 Y60 F6000', 'M204 P8000 T6000', 'G1 X70 Y60', 'M204 P9000 T2000', 'G1 X80 Y60'])]);
    const out = quiet(file, caps);
    expect(out).toContain('M204 S2500 ; hush S=10000');
    expect(out).toContain('M204 P2500 T2500 ; hush P=8000 T=6000');
    // The firmware takes the smaller of P and T, which is already under the cap.
    expect(out).toContain('M204 P9000 T2000');
  });

  it('applies the cap before the first move of a layer that has no acceleration line of its own', () => {
    const file = fixture([layer(0.2, ['G1 Z.2 F1200', 'G1 X60 Y60 F6000'])]);
    const out = quiet(file, caps);
    expect(after(out, 'G1 Z.2 F1200', 3)).toEqual(['G1 Z.2 F1200', 'SET_VELOCITY_LIMIT ACCEL=2500 ; hush+', 'G1 X60 Y60 F6000']);
  });

  it('puts the sliced acceleration back when the quiet stretch ends', () => {
    const file = fixture([layer(0.2, ['G1 X60 Y60 F6000']), layer(0.4, ['G1 X90 Y90'])]);
    const out = body(rewrite(file.bytes, file.index, [caps, null]).output);
    const second = out.lastIndexOf(';LAYER_CHANGE');
    expect(out.slice(second - 1, second + 1)).toEqual(['SET_VELOCITY_LIMIT ACCEL=10000 ; hush+', ';LAYER_CHANGE']);
  });

  it('re-states the cap straight after SM_PRINT_PREEXTRUDE_FILAMENT, which sets M204 S10000', () => {
    const file = fixture([
      layer(0.2, [
        'SET_VELOCITY_LIMIT ACCEL=10000 ACCEL_TO_DECEL=5000',
        'G1 X60 Y60 F6000',
        'T1',
        'SM_PRINT_PREEXTRUDE_FILAMENT INDEX=1',
        '; CP TOOLCHANGE END',
        'G1 Z.6 F1200',
        'G1 X90 Y90 F6000',
      ]),
    ]);
    const result = rewrite(file.bytes, file.index, [caps]);
    // Straight after the macro, not merely before the next XY move: the Z move in between runs under it too.
    // The Z move also gets a lower corner speed for itself (see "corner speed on moves the firmware holds to their own limit").
    expect(after(body(result.output), 'SM_PRINT_PREEXTRUDE_FILAMENT INDEX=1', 7)).toEqual([
      'SM_PRINT_PREEXTRUDE_FILAMENT INDEX=1',
      'SET_VELOCITY_LIMIT ACCEL=2500 ; hush+',
      '; CP TOOLCHANGE END',
      'SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=4 ; hush+',
      'G1 Z.6 F1200',
      'SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=8 ; hush+',
      'G1 X90 Y90 F6000',
    ]);
    // The slicer's line and the re-statement both count as acceleration lowered.
    expect(result.edits.accelLinesCapped).toBe(2);
  });

  it('does not add an acceleration line after a pre-extrude in a layer that is not quiet', () => {
    const file = fixture([layer(0.2, ['G1 X60 Y60 F6000']), layer(0.4, ['T1', 'SM_PRINT_PREEXTRUDE_FILAMENT INDEX=1', 'G1 X90 Y90 F6000'])]);
    const out = body(rewrite(file.bytes, file.index, [caps, null]).output);
    expect(after(out, 'SM_PRINT_PREEXTRUDE_FILAMENT INDEX=1', 2)).toEqual(['SM_PRINT_PREEXTRUDE_FILAMENT INDEX=1', 'G1 X90 Y90 F6000']);
  });
});

describe('tool changes', () => {
  it('caps VELOCITY immediately before T<n> and lifts it immediately after, before the pre-extrude', () => {
    const file = fixture([layer(0.2, ['G1 X60 Y60 F6000', '; CP TOOLCHANGE START', 'T2', 'SM_PRINT_PREEXTRUDE_FILAMENT INDEX=2', '; CP TOOLCHANGE END'])]);
    const result = rewrite(file.bytes, file.index, [only({ dockSpeed: 200 })]);
    const out = body(result.output);
    expect(after(out, '; CP TOOLCHANGE START', 6)).toEqual([
      '; CP TOOLCHANGE START',
      'SET_VELOCITY_LIMIT VELOCITY=200 ; hush+',
      'T2',
      'SET_VELOCITY_LIMIT VELOCITY=500 ; hush+',
      'SM_PRINT_PREEXTRUDE_FILAMENT INDEX=2',
      '; CP TOOLCHANGE END',
    ]);
    expect(result.edits.toolChangesWrapped).toBe(1);
  });

  // lava/fluidd.cfg INNER_ROUGHLY_CLEAN_NOZZLE_BASE_DISCARD wipes the nozzle at F10000. It runs
  // under the dock cap when PRINT_END unloads filament (SM_PRINT_END_AUTO_UNLOAD_FILAMENT) and
  // when a print paused on a tool change resumes (INNER_RESUME), and a speed cap cannot tell it
  // from a dock move.
  it('never sets a dock cap that would slow the firmware\'s own nozzle wipe, at any built-in level', () => {
    const file = fixture([layer(0.2, ['G1 X60 Y60 F6000', 'T1', 'SM_PRINT_PREEXTRUDE_FILAMENT INDEX=1', 'G1 X90 Y90 F6000'])]);
    for (const level of ['evening', 'night', 'silent'] as const) {
      const out = body(rewrite(file.bytes, file.index, [LEVELS[level]]).output);
      const caps = out.flatMap((l) => {
        const m = /^SET_VELOCITY_LIMIT VELOCITY=(\S+) ; hush\+$/.exec(l);
        return m ? [Number(m[1])] : [];
      });
      expect(caps.length, level).toBe(4);
      for (const cap of caps) expect(cap, level).toBeGreaterThanOrEqual(10000 / 60);
    }
  });

  it('leaves a tool change in a sliced layer alone', () => {
    const file = fixture([layer(0.2, ['G1 X60 Y60 F30000']), layer(0.4, ['T2', 'SM_PRINT_PREEXTRUDE_FILAMENT INDEX=2'])]);
    const result = rewrite(file.bytes, file.index, [night, null]);
    expect(text(result.output)).not.toContain(' VELOCITY=');
    expect(body(result.output).slice(-END_BLOCK.length - 2)).toEqual(['T2', 'SM_PRINT_PREEXTRUDE_FILAMENT INDEX=2', ...END_BLOCK]);
    expect(result.edits.toolChangesWrapped).toBe(0);
  });
});

describe('Z limits and corner speed', () => {
  const caps = only({ squareCornerVelocity: 6, zAccel: 200, zVelocity: 15 });
  const set = ['SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=6 ; hush+', 'SET_MAX_Z_ACCEL A=200 ; hush+', 'SET_MAX_Z_VELOCITY V=15 ; hush+'];
  const stock = ['SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=8 ; hush+', 'SET_MAX_Z_ACCEL A=500 ; hush+', 'SET_MAX_Z_VELOCITY V=30 ; hush+'];
  const five = [0.2, 0.4, 0.6, 0.8, 1].map((z) => layer(z, [`G1 Z${z} F1200`, 'G1 X60 Y60 F6000']));

  it('sets them once at the start of each quiet stretch and restores stock values at its end', () => {
    const file = fixture(five);
    const plan: LayerLevel[] = [null, caps, caps, null, caps];
    const out = body(rewrite(file.bytes, file.index, plan).output);
    const starts = out.flatMap((l, i) => (l === ';LAYER_CHANGE' ? [i] : []));
    expect(out.slice((starts[1] as number) - 3, starts[1])).toEqual(set);
    expect(out.slice((starts[3] as number) - 3, starts[3])).toEqual(stock);
    expect(out.slice((starts[4] as number) - 3, starts[4])).toEqual(set);
    // The last layer is quiet, so the end block is too, up to PRINT_END.
    const end = out.indexOf('PRINT_END', starts[4]);
    expect(out.slice(end + 1, end + 4)).toEqual(stock);
    // Nothing is repeated between two quiet layers that follow each other.
    expect(out.filter((l) => l.endsWith('; hush+'))).toHaveLength(12);
  });

  it('restores them straight after PRINT_END when the last layer runs up to it', () => {
    const file = fixture(five, { lastLayerToEnd: true });
    const out = body(rewrite(file.bytes, file.index, five.map(() => caps)).output);
    const end = out.indexOf('PRINT_END');
    expect(out.slice(end + 1, end + 4)).toEqual(stock);
    expect(out.slice(end + 4).join('\n')).not.toContain('hush');
  });

  it('restores to what the file itself last set, not blindly to stock', () => {
    const start = [...START_BLOCK, 'SET_MAX_Z_ACCEL A=300', 'SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=7'];
    const file = fixture([layer(0.2, ['G1 X60 Y60 F6000']), layer(0.4, ['G1 X90 Y90'])], { start });
    const out = body(rewrite(file.bytes, file.index, [caps, null]).output);
    expect(out).toContain('SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=7 ; hush+');
    expect(out).toContain('SET_MAX_Z_ACCEL A=300 ; hush+');
    expect(out).not.toContain('SET_MAX_Z_ACCEL A=500 ; hush+');
  });

  it('lowers a limit line the slicer wrote inside a quiet layer', () => {
    const file = fixture([layer(0.2, ['SET_MAX_Z_ACCEL A=400', 'SET_MAX_Z_VELOCITY V=25', 'SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=9', 'G1 X60 Y60 F6000'])]);
    const out = quiet(file, caps);
    expect(out).toContain('SET_MAX_Z_ACCEL A=200 ; hush A=400');
    expect(out).toContain('SET_MAX_Z_VELOCITY V=15 ; hush V=25');
    expect(out).toContain('SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=6 ; hush SQUARE_CORNER_VELOCITY=9');
  });
});

describe('fans', () => {
  it('caps the auxiliary fan (M106 P2) and nothing else', () => {
    const file = fixture([layer(0.2, ['M106 P2 S178', 'M106 S255', 'M106 P3 S200', 'G1 X60 Y60 F6000', 'M106 P2 S100'])]);
    const result = rewrite(file.bytes, file.index, [only({ auxFanMax: 0.5 })]);
    const out = body(result.output);
    expect(out).toContain('M106 P2 S127 ; hush S=178');
    expect(out).toContain('M106 S255');
    expect(out).toContain('M106 P3 S200');
    expect(out).toContain('M106 P2 S100');
    expect(result.edits.fanLinesCapped).toBe(1);
  });

  it('caps the part fan only when the policy asks for it', () => {
    const file = fixture([layer(0.2, ['M106 S255', 'G1 X60 Y60 F6000', 'M106', 'M106 S90'])]);
    const out = quiet(file, only({ partFanMax: 0.5 }));
    expect(out).toContain('M106 S127 ; hush S=255');
    // M106 without S is full speed.
    expect(out).toContain('M106 S127 ; hush S+');
    expect(out).toContain('M106 S90');
  });

  it('switches the auxiliary fan off at a ceiling of 0', () => {
    const file = fixture([layer(0.2, ['M106 P2 S178', 'G1 X60 Y60 F6000'])]);
    expect(quiet(file, only({ auxFanMax: 0 }))).toContain('M106 P2 S0 ; hush S=178');
  });

  it('applies the ceiling to a fan that was set before the quiet stretch, and puts it back after', () => {
    const start = [...START_BLOCK, 'M106 P2 S178'];
    const file = fixture([layer(0.2, ['G1 X60 Y60 F6000']), layer(0.4, ['G1 X90 Y90 F6000']), layer(0.6, ['G1 X20 Y20 F6000'])], { start });
    const out = body(rewrite(file.bytes, file.index, [null, only({ auxFanMax: 0.5 }), null]).output);
    const starts = out.flatMap((l, i) => (l === ';LAYER_CHANGE' ? [i] : []));
    expect(out[(starts[1] as number) - 1]).toBe('M106 P2 S127 ; hush+');
    expect(out[(starts[2] as number) - 1]).toBe('M106 P2 S178 ; hush+');
  });
});

describe('the top cover', () => {
  const moves = [layer(0.2, ['G1 X60 Y60 F6000']), layer(0.4, ['G1 X90 Y90 F6000']), layer(0.6, ['G1 X20 Y20 F6000'])];
  const cover = (out: string[]): string[] => out.filter((l) => l.startsWith('SET_PURIFIER_MODE'));
  const rewritten = (start: string[], levels: LayerLevel[]) => {
    const file = fixture(moves, { start: [...START_BLOCK, ...start] });
    return rewrite(file.bytes, file.index, levels);
  };

  it('lowers the exhaust fan for the quiet layers with every other setting repeated, and gives the sliced line back after them', () => {
    const result = rewritten([COVER_LINE], [null, only({ coverFanMax: 0.3 }), null]);
    const out = body(result.output);
    expect(cover(out)).toEqual([
      COVER_LINE,
      'SET_PURIFIER_MODE MODE=1 DESIRE_TEMP=42 ALARM_TEMP=48 FAN_SPEED=0.3 DELAY_OFF=0 ; hush+',
      `${COVER_LINE} ; hush+`,
    ]);
    const starts = out.flatMap((l, i) => (l === ';LAYER_CHANGE' ? [i] : []));
    expect(out[(starts[1] as number) - 1]).toContain('FAN_SPEED=0.3');
    expect(out[(starts[2] as number) - 1]).toBe(`${COVER_LINE} ; hush+`);
    expect(result.edits.coverFanLinesCapped).toBe(1);
    expect(result.edits.fanLinesCapped).toBe(0);
  });

  it('does not switch the fan back on after PRINT_END, which switches the cover off', () => {
    const silent = only({ coverFanMax: 0 });
    const out = body(rewritten([COVER_LINE], [silent, silent, silent]).output);
    expect(cover(out)).toEqual([COVER_LINE, 'SET_PURIFIER_MODE MODE=1 DESIRE_TEMP=42 ALARM_TEMP=48 FAN_SPEED=0 DELAY_OFF=0 ; hush+']);
  });

  it('writes the speed a line leaves out, which the firmware takes as 60 %', () => {
    const out = body(rewritten(['SET_PURIFIER_MODE MODE=1 DESIRE_TEMP=45'], [null, only({ coverFanMax: 0.3 }), null]).output);
    expect(cover(out).slice(1)).toEqual(['SET_PURIFIER_MODE MODE=1 DESIRE_TEMP=45 FAN_SPEED=0.3 ; hush+', 'SET_PURIFIER_MODE MODE=1 DESIRE_TEMP=45 ; hush+']);
  });

  it('leaves the cover alone where it heats the chamber, is slower already, or may not turn itself back up', () => {
    for (const line of [
      'SET_PURIFIER_MODE MODE=3 DESIRE_TEMP=45 FAN_SPEED=0.6 DELAY_OFF=600',
      'SET_PURIFIER_MODE MODE=1 DESIRE_TEMP=42 FAN_SPEED=0.2',
      `${COVER_LINE} DYNAMIC_FAN_CONTROL=0`,
      'SET_PURIFIER_MODE MODE=0',
    ]) {
      const policy = only({ coverFanMax: 0.3, zAccel: 200 });
      expect(cover(body(rewritten([COVER_LINE, line], [policy, policy, policy]).output))).toEqual([COVER_LINE, line]);
    }
  });

  it('lowers a line inside a quiet layer in place, and records the sliced speed', () => {
    const file = fixture([layer(0.2, [COVER_LINE, 'G1 X60 Y60 F6000', 'SET_PURIFIER_MODE MODE=1 ; user'])]);
    expect(cover(quiet(file, only({ coverFanMax: 0.3 })))).toEqual([
      'SET_PURIFIER_MODE MODE=1 DESIRE_TEMP=42 ALARM_TEMP=48 FAN_SPEED=0.3 DELAY_OFF=0 ; hush FAN_SPEED=0.6',
      'SET_PURIFIER_MODE MODE=1 FAN_SPEED=0.3 ; user ; hush FAN_SPEED+',
    ]);
  });
});

describe('surface protection', () => {
  const caps = only({ travelSpeed: 200, printSpeed: 140, accel: 2500 });
  const walls = layer(0.2, [
    'G1 X60 Y60 F6000',
    ';TYPE:Outer wall',
    'SET_VELOCITY_LIMIT ACCEL=5000 ACCEL_TO_DECEL=2500',
    'G1 F12000',
    'G1 X100 Y60 E1.5',
    'G1 X100 Y100 E1.5',
    ';TYPE:Inner wall',
    'SET_VELOCITY_LIMIT ACCEL=10000 ACCEL_TO_DECEL=5000',
    'G1 F15000',
    'G1 X60 Y100 E1.5',
  ]);

  it('leaves outer-wall extrusion at its sliced speed and acceleration by default', () => {
    const out = quiet(fixture([walls]), caps);
    expect(after(out, ';TYPE:Outer wall', 7)).toEqual([
      ';TYPE:Outer wall',
      'SET_VELOCITY_LIMIT ACCEL=5000 ACCEL_TO_DECEL=2500',
      'G1 F12000',
      'G1 X100 Y60 E1.5',
      'G1 X100 Y100 E1.5',
      ';TYPE:Inner wall',
      'SET_VELOCITY_LIMIT ACCEL=2500 ACCEL_TO_DECEL=1250 ; hush ACCEL=10000/5000',
    ]);
    expect(out).toContain('G1 F8400 ; hush F=15000');
  });

  it('gives an outer wall its sliced acceleration back after a capped travel move inside the section', () => {
    const file = fixture([
      layer(0.2, [';TYPE:Outer wall', 'SET_VELOCITY_LIMIT ACCEL=5000 ACCEL_TO_DECEL=2500', 'G1 X60 Y60 F6000', 'G1 F12000', 'G1 X100 Y60 E1.5']),
    ]);
    expect(after(quiet(file, caps), ';TYPE:Outer wall', 6)).toEqual([
      ';TYPE:Outer wall',
      'SET_VELOCITY_LIMIT ACCEL=2500 ACCEL_TO_DECEL=1250 ; hush ACCEL=5000/2500',
      'G1 X60 Y60 F6000',
      'G1 F12000',
      'SET_VELOCITY_LIMIT ACCEL=5000 ; hush+',
      'G1 X100 Y60 E1.5',
    ]);
  });

  it('caps outer walls too when protectSurface is off', () => {
    const out = quiet(fixture([walls]), caps, { protectSurface: false });
    expect(out).toContain('SET_VELOCITY_LIMIT ACCEL=2500 ACCEL_TO_DECEL=1250 ; hush ACCEL=5000/2500');
    expect(out).toContain('G1 F8400 ; hush F=12000');
  });

  it('still caps travel inside an outer-wall section', () => {
    const file = fixture([layer(0.2, [';TYPE:Outer wall', 'G1 X60 Y60 F30000', 'G1 X100 Y60 E1.5 F12000', 'G1 X150 Y150 F30000'])]);
    const out = quiet(file, only({ travelSpeed: 200, printSpeed: 140 }));
    expect(out).toContain('G1 X60 Y60 F12000 ; hush F=30000');
    expect(out).toContain('G1 X100 Y60 E1.5 F12000');
    expect(out).toContain('G1 X150 Y150 F12000 ; hush F=30000');
  });
});

describe('end of the print', () => {
  const two = [layer(0.2, ['G1 X60 Y60 F30000']), layer(0.4, ['G1 X90 Y90 F30000'])];

  it('runs the end block under the last layer\'s policy, caps the park speed right before PRINT_END and puts every limit back straight after it', () => {
    const file = fixture(two);
    const result = rewrite(file.bytes, file.index, [night, night]);
    const out = body(result.output);
    const end = out.indexOf('PRINT_END');
    expect(out.slice(end - 3, end + 7)).toEqual([
      'M106 S0',
      'M106 P2 S0',
      'SET_VELOCITY_LIMIT VELOCITY=200 ; hush+',
      'PRINT_END',
      'SET_VELOCITY_LIMIT VELOCITY=500 ; hush+',
      'SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=8 ; hush+',
      'SET_MAX_Z_ACCEL A=500 ; hush+',
      'SET_MAX_Z_VELOCITY V=30 ; hush+',
      'SET_VELOCITY_LIMIT ACCEL=10000 ; hush+',
      '; EXECUTABLE_BLOCK_END',
    ]);
    expect(result.endQuiet).toBe(true);
  });

  it('leaves the end block as sliced when the last layer is not quiet', () => {
    const file = fixture(two);
    const result = rewrite(file.bytes, file.index, [night, null]);
    expect(text(result.output).endsWith(`${END_BLOCK.join('\n')}\n`)).toBe(true);
    expect(result.endQuiet).toBe(false);
  });

  it('leaves the end block as sliced when nothing says where its motion stops', () => {
    const end = END_BLOCK.filter((l) => l !== 'PRINT_END');
    const file = fixture(two, { end });
    const result = rewrite(file.bytes, file.index, [night, night]);
    expect(text(result.output).endsWith(`${end.join('\n')}\n`)).toBe(true);
    expect(result.endQuiet).toBe(false);
  });
});

describe('corner speed on moves the firmware holds to their own limit', () => {
  it('lowers the corner speed for a wipe when the acceleration is lowered, and puts it back for the next travel', () => {
    const file = fixture([
      layer(0.2, [';TYPE:Inner wall', 'G1 X60 Y60 F6000', 'G1 X100 Y60 E1.5 F6000', ';WIPE_START', 'G1 X98 Y60 E-.2', ';WIPE_END', 'G1 X20 Y20 F30000']),
    ]);
    const out = quiet(file, only({ accel: 2500 }));
    // 8 x sqrt(2500 / 10000): a wipe keeps max_extrude_only_accel, so scv^2 / max_accel may not grow.
    expect(after(out, ';WIPE_START', 5)).toEqual([
      ';WIPE_START',
      'SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=4 ; hush+',
      'G1 X98 Y60 E-.2',
      ';WIPE_END',
      'SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=8 ; hush+',
    ]);
  });

  it('leaves the corner speed alone on a move with Z when Z acceleration is lowered as far as XY', () => {
    const file = fixture([layer(0.2, ['G1 X60 Y60 F6000', 'G1 X90 Y90 Z.6 F30000', 'G1 X20 Y20 F30000'])]);
    const out = quiet(file, only({ accel: 5000, zAccel: 250 }));
    expect(out.join('\n')).not.toContain('SQUARE_CORNER_VELOCITY');
  });

  it('lowers it on a move with Z when XY acceleration is lowered further than Z', () => {
    const file = fixture([layer(0.2, ['G1 X60 Y60 F6000', 'G1 X90 Y90 Z.6 F30000', 'G1 X20 Y20 F30000'])]);
    const out = quiet(file, only({ accel: 5000, zAccel: 300 }));
    // 8 x sqrt(5000 x 500 / (10000 x 300)) = 7.302, rounded down.
    expect(after(out, 'SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=7.302 ; hush+', 3)).toEqual([
      'SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=7.302 ; hush+',
      'G1 X90 Y90 Z.6 F30000',
      'SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=8 ; hush+',
    ]);
  });
});

describe('header block', () => {
  it('is written straight after "; HEADER_BLOCK_END" and names the version, the caps and the plan', () => {
    const file = fixture([layer(0.2, ['G1 X60 Y60 F30000']), layer(0.4, ['G1 X90 Y90']), layer(0.6, ['G1 X20 Y20'])]);
    const output = rewrite(file.bytes, file.index, [null, night, night], { headerNotes: ['mode=quiet_hours windows=22:00-07:00'] }).output;
    const out = lines(output);
    const at = out.indexOf('; HEADER_BLOCK_END');
    expect(out.slice(at + 1, at + 8)).toEqual([
      '; hush: version=0.4.0 format=2',
      '; hush: each changed line ends with its sliced values after "; hush", each added line ends with "; hush+"',
      '; hush: policy id=night travel=200 print=140 accel=2500 corner=6 z_accel=200 z_velocity=15 dock=200 aux_fan=0.5 part_fan=sliced cover_fan=0.3',
      '; hush: protect_surface=1',
      '; hush: layers=3 quiet_layers=2',
      '; hush: plan=1:normal,2-3:night',
      '; hush: mode=quiet_hours windows=22:00-07:00',
    ]);
    const header = readHushHeader(output);
    expect(header?.version).toBe('0.4.0');
    expect(header?.lines).toHaveLength(7);
    expect(readHushHeader(file.bytes)).toBeNull();
  });

  it('goes to the top of a file that has no header block', () => {
    const start = ['M83', 'G28', 'G1 X30 Y30 F30000'];
    const file = fixture([layer(0.2, ['G1 X60 Y60 F30000'])], { start });
    const out = lines(rewrite(file.bytes, file.index, [night]).output);
    expect(out[0]).toBe('; hush: version=0.4.0 format=2');
  });
});

describe('line endings', () => {
  const body3 = [
    layer(0.2, ['SET_VELOCITY_LIMIT ACCEL=10000 ACCEL_TO_DECEL=5000', 'G1 X60 Y60 F30000', 'T1', 'SM_PRINT_PREEXTRUDE_FILAMENT INDEX=1', 'M106 P2 S200']),
    layer(0.4, ['G1 X90 Y90']),
  ];

  it('writes CRLF on every line of a CRLF file, added lines included', () => {
    const file = fixture(body3, { eol: '\r\n' });
    const out = text(rewrite(file.bytes, file.index, [night, null]).output);
    expect(out).toContain('; hush+\r\n');
    expect(out).toContain('; hush: version=0.4.0 format=2\r\n');
    expect(out.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
  });

  it('writes LF only in an LF file', () => {
    const file = fixture(body3);
    expect(text(rewrite(file.bytes, file.index, [night, null]).output)).not.toContain('\r');
  });

  it('does not add a final line ending to a file that has none', () => {
    const file = fixture(body3, { finalNewline: false, lastLayerToEnd: true, end: [] });
    const out = text(rewrite(file.bytes, file.index, [night, night]).output);
    expect(out.endsWith('\n')).toBe(false);
    expect(out.endsWith('; hush+')).toBe(true);
  });
});
