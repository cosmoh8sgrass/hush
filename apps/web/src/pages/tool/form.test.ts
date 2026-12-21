import type { QuietPolicy } from '@u1-hush/core';
import { describe, expect, it } from 'vitest';
import type { LevelTable } from '../../engine';
import { toDateTimeInputValue } from '../../lib/format';
import { acceptsFileName, buildOptions, defaultForm, sampleForm, type FormState } from './form';

const NOW = Date.UTC(2026, 11, 21, 12, 0);

function policy(id: string, auxFanMax: number | null): QuietPolicy {
  return {
    id,
    label: id,
    travelSpeed: 200,
    printSpeed: 140,
    accel: 2500,
    squareCornerVelocity: 6,
    zAccel: 200,
    zVelocity: 15,
    dockSpeed: 200,
    auxFanMax,
    partFanMax: null,
  };
}

const LEVELS: LevelTable = {
  normal: policy('normal', null),
  evening: policy('evening', null),
  night: policy('night', 0.5),
  silent: policy('silent', 0),
};

function form(patch: Partial<FormState>): FormState {
  return { ...defaultForm(), ...patch };
}

function expectOk(result: ReturnType<typeof buildOptions>) {
  if (!result.ok) throw new Error(`expected options, got errors: ${result.errors.join(' | ')}`);
  return result;
}

describe('buildOptions', () => {
  it('quiets the whole print by default, starting now', () => {
    const { options, submitted } = expectOk(buildOptions(defaultForm(), LEVELS, NOW));
    expect(options.level).toBe('night');
    expect(options.startAt).toBe(NOW);
    expect(options.quietHours).toBeUndefined();
    expect(options.finishBy).toBeUndefined();
    expect(options.abTest).toBeUndefined();
    expect(options.protectSurface).toBe(true);
    expect(submitted.quietHours).toBeNull();
    expect(submitted.abBlockSeconds).toBeNull();
  });

  it('sends the quiet windows when quiet hours are chosen', () => {
    const windows = [
      { start: '22:00', end: '07:00' },
      { start: '13:00', end: '14:30' },
    ];
    const { options } = expectOk(buildOptions(form({ when: 'hours', windows }), LEVELS, NOW));
    expect(options.quietHours).toEqual(windows);
  });

  it('uses the chosen start time and a finish-by after it', () => {
    const startAt = NOW + 3 * 3600_000;
    const finishBy = startAt + 9 * 3600_000;
    const { options } = expectOk(
      buildOptions(
        form({
          startMode: 'at',
          startValue: toDateTimeInputValue(startAt),
          finishByOn: true,
          finishByValue: toDateTimeInputValue(finishBy),
        }),
        LEVELS,
        NOW,
      ),
    );
    expect(options.startAt).toBe(startAt);
    expect(options.finishBy).toBe(finishBy);
  });

  it('rejects a finish-by time that is not after the start', () => {
    const result = buildOptions(form({ finishByOn: true, finishByValue: toDateTimeInputValue(NOW - 60_000) }), LEVELS, NOW);
    expect(result).toEqual({ ok: false, errors: ['The finish-by time is before the print starts.'] });
  });

  it('asks for the missing pieces instead of guessing', () => {
    const result = buildOptions(
      form({ startMode: 'at', startValue: '', finishByOn: true, finishByValue: '', when: 'hours', windows: [{ start: '', end: '07:00' }] }),
      LEVELS,
      NOW,
    );
    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.errors).toHaveLength(3);
  });

  it('refuses a window that starts and ends at the same time', () => {
    const result = buildOptions(form({ when: 'hours', windows: [{ start: '08:00', end: '08:00' }] }), LEVELS, NOW);
    expect(result.ok).toBe(false);
  });

  it('turns the A/B switch into a block length and drops quiet hours and finish-by', () => {
    const { options, submitted } = expectOk(
      buildOptions(
        form({
          when: 'hours',
          abTest: true,
          abBlockSeconds: 300,
          finishByOn: true,
          finishByValue: toDateTimeInputValue(NOW + 3600_000),
        }),
        LEVELS,
        NOW,
      ),
    );
    expect(options.abTest).toEqual({ blockSeconds: 300 });
    expect(options.quietHours).toBeUndefined();
    expect(options.finishBy).toBeUndefined();
    expect(submitted.quietHours).toBeNull();
    expect(submitted.abBlockSeconds).toBe(300);
  });

  it('does not check options the A/B test ignores', () => {
    const result = buildOptions(
      form({ abTest: true, when: 'hours', windows: [{ start: '', end: '' }], finishByOn: true, finishByValue: '' }),
      LEVELS,
      NOW,
    );
    expect(result.ok).toBe(true);
  });

  describe('the auxiliary fan switch', () => {
    it('sends the built-in level when the fan may be limited', () => {
      expect(expectOk(buildOptions(form({ limitAuxFan: true }), LEVELS, NOW)).options.level).toBe('night');
    });

    it('sends the same policy without the fan cap when the fan must be left alone', () => {
      const { options } = expectOk(buildOptions(form({ limitAuxFan: false }), LEVELS, NOW));
      expect(options.level).toEqual({ ...LEVELS.night, auxFanMax: null });
    });

    it('keeps the level id when the level has no fan cap to remove', () => {
      const { options } = expectOk(buildOptions(form({ level: 'evening', limitAuxFan: false }), LEVELS, NOW));
      expect(options.level).toBe('evening');
    });

    it('keeps the level id when the engine gave no level table', () => {
      expect(expectOk(buildOptions(form({ limitAuxFan: false }), null, NOW)).options.level).toBe('night');
    });
  });

  it('changes its signature when any option changes', () => {
    const a = expectOk(buildOptions(defaultForm(), LEVELS, NOW)).submitted.signature;
    const b = expectOk(buildOptions(form({ protectSurface: false }), LEVELS, NOW)).submitted.signature;
    expect(a).not.toBe(b);
  });
});

describe('sampleForm', () => {
  it('starts the sample print in the evening with quiet hours on', () => {
    const sample = sampleForm(NOW);
    expect(sample.when).toBe('hours');
    expect(sample.startMode).toBe('at');
    expect(sample.startValue).toMatch(/T19:30$/);
    expect(buildOptions(sample, LEVELS, NOW).ok).toBe(true);
  });
});

describe('acceptsFileName', () => {
  it('takes sliced G-code in either container', () => {
    expect(acceptsFileName('benchy.gcode')).toBe(true);
    expect(acceptsFileName('Dragon.GCODE.3MF')).toBe(true);
  });

  it('turns away other files', () => {
    expect(acceptsFileName('model.stl')).toBe(false);
    expect(acceptsFileName('notes.txt')).toBe(false);
  });
});
