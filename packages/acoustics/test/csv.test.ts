import { describe, expect, it } from 'vitest';
import { analyzeAB, CSV_COLUMNS, exportRecording, importRecording, isRecordingCsv, makeTestPlan, recordingFromCsv, recordingToCsv, syntheticRecording, type Recording } from '../src/index.js';

const plan = makeTestPlan({ blocks: 8, seed: 5 });

function recording(): Recording {
  const made = syntheticRecording({ plan, offsetSeconds: 20, stretch: 1, normalDb: -38, quietDb: -45, fanDb: -50, noiseDb: 1.2, toneHz: { normal: [2300, 3400], quiet: [1000, 1400] }, thumpsPerMinute: { normal: 6, quiet: 2 }, startedAt: '2026-12-21T22:58:30.000Z', note: 'Zürich, "top cover" on; 1 m', seed: 9 });
  // A hole, a clipped second and a last second cut short, as a real one has.
  made.levels.fill(NaN, 100 * 8, 103 * 8);
  made.levels = made.levels.slice(0, -3);
  made.clippedSeconds = [12];
  made.gaps = [{ atSeconds: 100, seconds: 3 }];
  made.sync = [{ planSeconds: 0, recordingSeconds: 20 }];
  // As its JSON file holds it, which rounds.
  return importRecording(exportRecording(made));
}

describe('a recording as a table', () => {
  const original = recording();
  const csv = recordingToCsv(original);

  it('reads back to the same recording, and so to the same result', () => {
    expect(isRecordingCsv(csv)).toBe(true);
    const back = recordingFromCsv(csv);
    expect(exportRecording(back)).toBe(exportRecording(original));
    expect(analyzeAB(back, plan).difference).toEqual(analyzeAB(original, plan).difference);
  });

  it('survives a spreadsheet that saves it with quotes, padding and its own line ends', () => {
    const width = csv.split('\n').find((l) => l.startsWith('second,'))!.split(',').length;
    const resaved = '\uFEFF' + csv.split('\n').map((l) => (l.startsWith('#') ? (l.includes(',') ? `"${l}"` : l) + ','.repeat(width - 1) : l)).join('\r\n');
    expect(exportRecording(recordingFromCsv(resaved))).toBe(exportRecording(original));
  });

  it('says what each column is, and has a row for each second with the levels a reader would work out', () => {
    const lines = csv.split('\n');
    const names = lines.find((l) => l.startsWith('second,'))!.split(',');
    for (const { name } of CSV_COLUMNS) {
      expect(lines.some((l) => l.startsWith(`# ${name}: `))).toBe(true);
      expect(names).toContain(name.split(' to ')[0]);
    }
    const row = (s: number): Record<string, string> => Object.fromEntries(lines[lines.findIndex((l) => l.startsWith('second,')) + 1 + s]!.split(',').map((v, i) => [names[i]!, v]));
    const at = row(12);
    expect(at).toMatchObject({ second: '12', time_utc: '2026-12-21T22:58:42Z', overloaded: '1', printing: '' });
    expect(row(25).printing).toBe(plan.segments[0]!.level);
    const fast = Array.from({ length: 8 }, (_, i) => Number(row(25)[`dba_${i + 1}`]));
    expect(Number(row(25).level_dba)).toBeCloseTo(10 * Math.log10(fast.reduce((t, v) => t + 10 ** (v / 10), 0) / 8), 1);
    expect(Number(row(25).loudest_dba)).toBe(Math.max(...fast));
    expect(row(101)).toMatchObject({ level_dba: '', dba_1: '' });
  });

  it('is described in the other file too, part by part', () => {
    const file = JSON.parse(exportRecording(original, { about: true })) as Record<string, unknown> & { about: Record<string, string> };
    const packed = Object.entries(file).filter(([, v]) => v !== null && typeof v === 'object' && 'encoding' in v).map(([k]) => k);
    expect(packed.length).toBeGreaterThan(2);
    for (const part of packed) expect(file.about[part]).toMatch(/base64/i);
    expect(exportRecording(importRecording(file))).toBe(exportRecording(original));
  });

  it('refuses a table that lost a row, its end or its numbers', () => {
    const lines = csv.trimEnd().split('\n');
    expect(() => recordingFromCsv(lines.filter((_, i) => i !== 60).join('\n'))).toThrow(/is missing/);
    expect(() => recordingFromCsv(lines.slice(0, -5).join('\n'))).toThrow(/end of this table is missing/);
    expect(() => recordingFromCsv(csv.replace(/(\n30,(?:[^,]*,){8})[^,]*/, '$1loud'))).toThrow(/"loud" is not a number/);
    expect(() => recordingFromCsv(lines.map((l) => (/^\d/.test(l) ? l.replace(/(\d)\.(\d)/g, '$1,$2') : l)).join('\n'))).toThrow(/changed the numbers/);
    expect(() => recordingFromCsv(lines.filter((l) => !l.startsWith('# settings')).join('\n'))).toThrow(/lines at the top/);
  });
});
