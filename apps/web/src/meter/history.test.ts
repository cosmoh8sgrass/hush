import { describe, expect, it } from 'vitest';
import { makeTestPlan, syntheticRecording, type Recording } from '@u1-hush/acoustics';
import { NO_CONDITIONS, type Conditions } from './conditions';
import { outcomeOf, sideBySide, type Past } from './history';
import type { Measurement } from './store';

const plan = makeTestPlan({ blocks: 14, seed: 5 });
const said: Conditions = { ...NO_CONDITIONS, placement: 'on the shelf', cover: 'on', firmware: '2.2.0' };

function heard(o: { normalDb?: number; cutDb: number; seed: number; level?: string; conditions?: Conditions; over?: Partial<Recording> }): Past {
  const { normalDb = -30, cutDb, seed, level = 'night', conditions = said } = o;
  const own = { ...plan, segments: plan.segments.map((s) => (s.quiet ? { ...s, level } : s)) };
  const made = syntheticRecording({ plan: own, offsetSeconds: 20, stretch: 1, normalDb, quietDb: normalDb - cutDb, noiseDb: 0.6, blockSigmaDb: 0.3, seed });
  const recording: Recording = { ...made, processor: 'worklet', plan: own, sync: [{ planSeconds: 0, recordingSeconds: 20 }], ...o.over };
  const measurement: Measurement = { id: String(seed), kind: 'ab', startedAt: Date.parse('2026-12-20T20:00:00Z'), headline: '', conditions, roomDb: null };
  return { measurement, outcome: outcomeOf(measurement, [recording]) };
}

describe('two earlier measurements side by side', () => {
  const night = heard({ cutDb: 4, seed: 1 });

  it('says how much more the second took away, with an interval around the truth', () => {
    const { figures, rows, caution } = sideBySide(night, heard({ cutDb: 7, seed: 2, level: 'silent' }));
    const [, more, low, high] = /took away ([\d.]+) dB more in the second\. 95 % interval: ([\d.]+) to ([\d.]+) dB/.exec(figures)!.map(Number);
    expect(more).toBeCloseTo(3, 0);
    expect(low).toBeLessThan(3);
    expect(high).toBeGreaterThan(3);
    expect(rows.filter((r) => r.differs)).toEqual([{ label: 'Quiet level', first: 'Night', second: 'Silent', differs: true }]);
    expect(caution).toBeNull();
  });

  it('does not make a difference out of two prints of the same setting', () => {
    const { figures } = sideBySide(night, heard({ cutDb: 4, seed: 3 }));
    expect(figures).toMatch(/^These two cannot be told apart\. In the second, quiet mode took away anything from [\d.]+ dB less to [\d.]+ dB more\.$/);
  });

  it('shows what a cover does to the level, which is in neither figure', () => {
    const { levels, rows } = sideBySide(night, heard({ normalDb: -33, cutDb: 4, seed: 4, conditions: { ...said, cover: 'off' } }));
    expect(levels[0]).toMatch(/^Normal printing was (2\.[5-9]|3\.[0-4]) dB quieter in the second\./);
    expect(levels[1]).toMatch(/^Quiet printing was (2\.[5-9]|3\.[0-4]) dB quieter/);
    expect(levels[2]).toMatch(/exactly the same spot\./);
    expect(rows).toContainEqual({ label: 'Top cover', first: 'on', second: 'off', differs: true });
  });

  it('compares no levels between two spots or two phones', () => {
    const moved = sideBySide(night, heard({ cutDb: 4, seed: 5, conditions: { ...said, placement: 'on the floor' } }));
    expect(moved.levels).toEqual(['The phone was not in the same spot, so how loud they were cannot be compared.']);
    const other = sideBySide(night, heard({ cutDb: 4, seed: 5, over: { userAgent: 'another phone' } }));
    expect(other.levels).toHaveLength(1);
    expect(other.levels[0]).toMatch(/same phone, browser/);
    expect(sideBySide(night, heard({ cutDb: 4, seed: 5, conditions: { ...said, placement: ' On the  shelf' } })).levels).toHaveLength(3);
  });

  it('warns when more than one thing changed, and says what nobody noted', () => {
    const { caution, rows } = sideBySide(night, heard({ cutDb: 7, seed: 2, level: 'silent', conditions: { ...said, cover: 'off', firmware: '' } }));
    expect(caution).toBe('More than one thing was different (quiet level, top cover), so this cannot say which of them made a change.');
    expect(rows).toContainEqual({ label: 'Firmware', first: '2.2.0', second: 'not said', differs: false });
    expect(rows.map((r) => r.label)).not.toContain('Phone');
  });

  it('compares nothing with a measurement that has no figure', () => {
    const broken = heard({ cutDb: 4, seed: 6, over: { agcActive: true } });
    expect(sideBySide(night, broken)).toMatchObject({ figures: 'The second measurement has no figure, so there is nothing to compare.', levels: [] });
    expect(sideBySide(broken, broken).figures).toMatch(/^Both measurements have no figure/);
  });
});
