import { readFileSync } from 'node:fs';
import { hush, HushError, openPrintFile, restorePrintFile, type HushReport } from '@u1-hush/core';
import { simulate } from '@u1-hush/sim';
import { describe, expect, it } from 'vitest';
import { de as deCommon } from './common/de';
import { zh as zhCommon } from './common/zh';
import { de } from './tool/de';
import { zh } from './tool/zh';

const languages = [
  ['de', { ...deCommon, ...de }],
  ['zh', { ...zhCommon, ...zh }],
] as const;
const read = (path: string): Buffer => readFileSync(new URL(`../../../../${path}`, import.meta.url));
const sorted = (codes: Iterable<string>): string[] => [...new Set(codes)].sort();
const codesIn = (path: string, pattern: RegExp): string[] => [...read(path).toString().matchAll(pattern)].map((found) => found[1] as string);

describe.each(languages)('%s has a sentence for every code of the engine', (_, words) => {
  it('warnings', () => {
    expect(sorted(Object.keys(words.warnings.engine))).toEqual(sorted(codesIn('packages/core/src/hush.ts', /code: '([a-z0-9-]+)'/g)));
  });
  it('warnings of the simulator', () => {
    expect(sorted(Object.keys(words.warnings.simulator))).toEqual(sorted(codesIn('packages/sim/src/simulate.ts', /\bwarn\(\s*'([a-z0-9-]+)'/g)));
  });
  it('what a check may find', () => {
    const rules = codesIn('packages/core/src/invariants.ts', /\bfail\(\s*'([a-z0-9-]+)'/g);
    expect(sorted(Object.keys(words.proof.violations))).toEqual(sorted([...rules, ...codesIn('packages/core/src/proof.ts', /code: '([a-z0-9-]+)'/g)]));
  });
});

const GCODE = read('fixtures/corpus/box-1t-pla.gcode').toString();
const THREE_MF = 'fixtures/corpus/box-1t-pla.gcode.3mf';
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const at = (hour: number): number => Date.UTC(2026, 11, 23, hour);
const NIGHT = { level: 'night', utcOffsetMinutes: 0, startAt: at(21) } as const;
const nightFrom = (start: string) => ({ ...NIGHT, quietHours: [{ start, end: '07:00' }] });
const other = GCODE.replaceAll('Snapmaker U1', 'Acme MK4');
/** After the start of layer 30, where the print is under way. */
const inside = (...lines: string[]): string => {
  const layer = GCODE.split(';LAYER_CHANGE').slice(0, 31).join(';LAYER_CHANGE').length;
  const next = GCODE.indexOf('\n', layer) + 1;
  return `${GCODE.slice(0, next)}${lines.join('\n')}\n${GCODE.slice(next)}`;
};

/** What a translation must not lose: numbers, names of commands and materials, names in quotes. */
const facts = (message: string): string[] => message.match(/\d+|\b[A-Z][A-Z0-9_]+\b|(?<=")[^"]+(?=")/g) ?? [];
const plain = (text: string): string => text.replace(/(?<=\d)[.,](?=\d{3})/g, '');

function expectSameFacts(own: string | null | undefined, message: string): void {
  expect(own, `for: ${message}`).toBeTruthy();
  expect(own).not.toMatch(/undefined|null|NaN|\?/);
  const missing = facts(plain(message)).filter((fact) => !plain(own as string).includes(fact));
  expect(missing, `${own}\nleaves out what this says: ${message}`).toEqual([]);
}

/** The engine's own sentences, so that a change of its words shows here when a translation picks facts out of them. */
describe('the facts in a message of the engine are in every language', () => {
  const box = (text: string, options: Parameters<typeof hush>[1]): HushReport => hush(bytes(text), options).report;
  const warned: Record<string, () => HushReport> = {
    'aux-fan-kept': () => box(GCODE, { ...NIGHT, level: 'silent' }),
    'breaks-off': () => box(GCODE.slice(0, GCODE.length / 2), { ...NIGHT, force: true }),
    'not-u1': () => box(other, { ...NIGHT, force: true }),
    'no-layers': () => box(GCODE.replaceAll(';LAYER_CHANGE', ';LAYER'), NIGHT),
    'quiet-hours-not-reached': () => box(GCODE, { ...nightFrom('23:00'), startAt: at(12) }),
    'light-off': () => box(GCODE, { ...NIGHT, lightOff: true }),
    'ab-test-few-blocks': () => box(GCODE, { ...NIGHT, abTest: true, abLevels: ['evening', 'night', 'silent'] }),
    'start-not-quiet': () => box(GCODE, { ...nightFrom('20:00') }),
    'fan-cap-risk': () => box(GCODE, NIGHT),
    pauses: () => box(inside('M600'), nightFrom('21:00')),
  };
  it.each(Object.keys(warned))('%s', (code) => {
    const report = (warned[code] as () => HushReport)();
    const message = report.warnings.find((warning) => warning.code === code)?.message as string;
    for (const [, words] of languages) expectSameFacts(words.warnings.engine[code]?.(message, report), message);
  });

  it('the simulator', () => {
    const lines = ['NOT_A_COMMAND A=1', 'G1 Xabc', 'G28', 'BED_MESH_CALIBRATE', 'G2 X100 Y100 R40', 'G2 X100 Y100', 'G91', 'G2 X1 I1', 'G90', 'T7', '%%', 'SM_PRINT_PREEXTRUDE_FILAMENT INDEX=9', 'SM_PRINT_PREEXTRUDE_FILAMENT', 'M190 S60', 'M204', 'G1 X100 F0', 'RESTORE_GCODE_STATE NAME=gone', 'SET_VELOCITY_LIMIT ACCEL=0'];
    const { warnings } = simulate(bytes(inside(...lines)));
    const report = box(GCODE, NIGHT);
    // The one that is left says that there are no layers at all.
    expect(sorted(['no-layers', ...warnings.map(({ code }) => code)])).toEqual(sorted(Object.keys(de.warnings.simulator)));
    for (const [, words] of languages) for (const { code, message } of warnings) expectSameFacts(words.warnings.simulator[code]?.(message, report), message);
  });

  const zipped = (change: (file: Uint8Array) => Uint8Array | void) => (): unknown => {
    const file = new Uint8Array(read(THREE_MF));
    return openPrintFile(change(file) ?? file, 'box.gcode.3mf').plates;
  };
  const refused: Record<string, () => unknown> = {
    'not-u1': () => hush(bytes(other), NIGHT),
    'not-sliced': () => hush(bytes('Shopping list\n'), NIGHT),
    'breaks-off': () => hush(bytes(GCODE.slice(0, GCODE.length / 2)), NIGHT),
    'edited-after-hush': () => {
      const quiet = new TextDecoder().decode(hush(bytes(GCODE), NIGHT).output);
      const edited = bytes(quiet.replace(/^G1 [^\n]*F\d+(?=[^\n]*; ?hush)/m, 'G1 X1'));
      return restorePrintFile(edited, openPrintFile(edited, 'box.gcode'));
    },
    'damaged end': zipped((file) => file.slice(0, file.length / 2)),
    'damaged directory': zipped((file) => void file.fill(0, file.length - 400, file.length - 30)),
    'damaged content': zipped((file) => void file.fill(7, file.length / 2, file.length / 2 + 40)),
  };
  it.each(Object.keys(refused))('%s', (name) => {
    let error: unknown;
    try {
      (refused[name] as () => unknown)();
    } catch (thrown) {
      error = thrown;
    }
    expect(error).toBeInstanceOf(HushError);
    const { code, message } = error as HushError;
    expect(name).toContain(code);
    for (const [, words] of languages) expectSameFacts(words.engine.errors[code](message), message);
  });
});
