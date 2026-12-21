import { join } from 'node:path';
import { HUSH_VERSION } from '@u1-hush/core';
import { afterAll, describe, expect, it } from 'vitest';
import { CORPUS, cleanWorkDirs, copyFixture, fixture, hush, library, workDir } from './run.js';

afterAll(cleanWorkDirs);

interface InfoJson {
  command: string;
  kind: string;
  plates: Array<{
    name: string;
    isU1: boolean;
    layers: number;
    toolChanges: number;
    predictedSeconds: number;
    slicerEstimateSeconds: number | null;
    hush: null | { version: string; plan: string[]; slicedSeconds: number };
  }>;
}

describe('hush info', () => {
  it('describes a sliced file with the same predicted time the main command reports', () => {
    const json = JSON.parse(hush(['info', join(CORPUS, 'quad-4t-pla.gcode'), '--json']).stdout) as InfoJson;
    const { results } = library(fixture('quad-4t-pla.gcode'), 'quad-4t-pla.gcode', { level: 'night' });
    expect(json).toMatchObject({ command: 'info', kind: 'gcode' });
    expect(json.plates).toHaveLength(1);
    expect(json.plates[0]).toMatchObject({ isU1: true, layers: 40, toolChanges: 120, hush: null });
    expect(json.plates[0]?.predictedSeconds).toBe(results[0]?.report.before.time);
  });

  it('says how a Hush file was made and what it costs against the sliced original', () => {
    const dir = workDir();
    copyFixture('quad-4t-pla.gcode.3mf', dir);
    expect(hush(['quad-4t-pla.gcode.3mf', '--level', 'evening', '--quiet'], dir).code).toBe(0);
    const json = JSON.parse(hush(['info', 'quad-4t-pla_hush.gcode.3mf', '--json'], dir).stdout) as InfoJson;
    const { results } = library(fixture('quad-4t-pla.gcode.3mf'), 'x.gcode.3mf', { level: 'evening' });
    const report = results[0]?.report;
    expect(json.kind).toBe('gcode3mf');
    expect(json.plates[0]?.name).toBe('plate_1.gcode');
    expect(json.plates[0]?.hush?.version).toBe(HUSH_VERSION);
    expect(json.plates[0]?.hush?.plan).toContain('mode=whole_print');
    expect(json.plates[0]?.hush?.slicedSeconds).toBe(report?.before.time);
    expect(json.plates[0]?.predictedSeconds).toBe(report?.after.time);
    // Hush rewrites the estimate inside the file it writes; info reports the slicer's own, from the original.
    expect(json.plates[0]?.slicerEstimateSeconds).toBe(results[0]?.before.index.meta.slicerEstimateSec);

    const text = hush(['info', 'quad-4t-pla_hush.gcode.3mf'], dir);
    expect(text.code).toBe(0);
    expect(text.stdout).toMatch(/^quad-4t-pla_hush\.gcode\.3mf: \.gcode\.3mf package with 1 plate, /);
    expect(text.stdout).toContain(`processed by Hush ${HUSH_VERSION}`);
  });
});
