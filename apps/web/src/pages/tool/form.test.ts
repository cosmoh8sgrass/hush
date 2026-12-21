import { describe, expect, it } from 'vitest';
import { toDateTimeInputValue } from '../../lib/format';
import { acceptsFileName, buildOptions, defaultForm, sampleForm, type FormState } from './form';

const NOW = Date.UTC(2026, 11, 21, 12, 0);

function form(patch: Partial<FormState>): FormState {
  return { ...defaultForm(), ...patch };
}

function expectOk(result: ReturnType<typeof buildOptions>) {
  if (!result.ok) throw new Error(`expected options, got errors: ${result.errors.join(' | ')}`);
  return result;
}

describe('buildOptions', () => {
  it('quiets the whole print by default, starting now', () => {
    const { options, submitted } = expectOk(buildOptions(defaultForm(), NOW));
    expect(options.level).toBe('night');
    expect(options.startAt).toBe(NOW);
    expect(options.quietHours).toBeUndefined();
    expect(options.finishBy).toBeUndefined();
    expect(options.abTest).toBeUndefined();
    expect(options.protectSurface).toBe(false);
    expect(submitted.quietHours).toBeNull();
  });

  it('sends the quiet windows when quiet hours are chosen', () => {
    const windows = [
      { start: '22:00', end: '07:00' },
      { start: '13:00', end: '14:30' },
    ];
    const { options } = expectOk(buildOptions(form({ when: 'hours', windows }), NOW));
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
        NOW,
      ),
    );
    expect(options.startAt).toBe(startAt);
    expect(options.finishBy).toBe(finishBy);
  });

  it('rejects a finish-by time that is not after the start', () => {
    const result = buildOptions(form({ finishByOn: true, finishByValue: toDateTimeInputValue(NOW - 60_000) }), NOW);
    expect(result).toEqual({ ok: false, errors: ['The finish-by time is before the print starts.'] });
  });

  it('asks for the missing pieces instead of guessing', () => {
    const result = buildOptions(
      form({ startMode: 'at', startValue: '', finishByOn: true, finishByValue: '', when: 'hours', windows: [{ start: '', end: '07:00' }] }),
      NOW,
    );
    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.errors).toHaveLength(3);
  });

  it('refuses a window that starts and ends at the same time', () => {
    const result = buildOptions(form({ when: 'hours', windows: [{ start: '08:00', end: '08:00' }] }), NOW);
    expect(result.ok).toBe(false);
  });

  it('turns the A/B switch on in the engine and drops quiet hours and finish-by', () => {
    const { options, submitted } = expectOk(
      buildOptions(
        form({
          when: 'hours',
          abTest: true,
          finishByOn: true,
          finishByValue: toDateTimeInputValue(NOW + 3600_000),
        }),
        NOW,
      ),
    );
    expect(options.abTest).toBe(true);
    expect(options.quietHours).toBeUndefined();
    expect(options.finishBy).toBeUndefined();
    expect(submitted.quietHours).toBeNull();
  });

  it('does not check options the A/B test ignores', () => {
    const result = buildOptions(
      form({ abTest: true, when: 'hours', windows: [{ start: '', end: '' }], finishByOn: true, finishByValue: '' }),
      NOW,
    );
    expect(result.ok).toBe(true);
  });

  describe('the auxiliary fan switch', () => {
    it('sends the built-in level and the switch as it is', () => {
      const on = expectOk(buildOptions(form({ limitAuxFan: true }), NOW)).options;
      const off = expectOk(buildOptions(form({ limitAuxFan: false }), NOW)).options;
      expect(on.level).toBe('night');
      expect(off.level).toBe('night');
      expect(on.limitAuxFan).toBe(true);
      expect(off.limitAuxFan).toBe(false);
    });
  });

  describe('protect surface finish', () => {
    it('starts off for a whole print and for an A/B test, and on for quiet hours', () => {
      expect(expectOk(buildOptions(form({ when: 'whole' }), NOW)).options.protectSurface).toBe(false);
      expect(expectOk(buildOptions(form({ when: 'hours' }), NOW)).options.protectSurface).toBe(true);
      expect(expectOk(buildOptions(form({ when: 'hours', abTest: true }), NOW)).options.protectSurface).toBe(false);
    });

    it('keeps the owner\'s choice whatever the timing', () => {
      expect(expectOk(buildOptions(form({ when: 'hours', protectSurface: false }), NOW)).options.protectSurface).toBe(false);
      expect(expectOk(buildOptions(form({ when: 'whole', protectSurface: true }), NOW)).options.protectSurface).toBe(true);
    });
  });

  it('changes its signature when any option changes', () => {
    const a = expectOk(buildOptions(defaultForm(), NOW)).submitted.signature;
    const b = expectOk(buildOptions(form({ protectSurface: false }), NOW)).submitted.signature;
    expect(a).not.toBe(b);
  });
});

describe('sampleForm', () => {
  it('starts the sample print in the evening with quiet hours on', () => {
    const sample = sampleForm(NOW);
    expect(sample.when).toBe('hours');
    expect(sample.startMode).toBe('at');
    expect(sample.startValue).toMatch(/T19:30$/);
    expect(buildOptions(sample, NOW).ok).toBe(true);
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
