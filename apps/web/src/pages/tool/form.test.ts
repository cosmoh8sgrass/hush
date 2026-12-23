import { describe, expect, it } from 'vitest';
import { toDateTimeInputValue } from '../../lib/format';
import { acceptsFileName, buildOptions, defaultForm, type FormState } from './form';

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
    const { options } = expectOk(buildOptions(defaultForm(), NOW));
    expect(options.level).toBe('night');
    expect(options.startAt).toBe(NOW);
    expect(options.quietHours).toBeUndefined();
    expect(options.finishBy).toBeUndefined();
    expect(options.abTest).toBeUndefined();
    expect(options.protectSurface).toBe(false);
  });

  it('sends the quiet windows when quiet hours are chosen', () => {
    const windows = [
      { start: '22:00', end: '07:00' },
      { start: '13:00', end: '14:30' },
    ];
    const { options } = expectOk(buildOptions(form({ when: 'hours', windows }), NOW));
    expect(options.quietHours).toEqual(windows);
  });

  it('refuses to let the printer wait for a time that has passed or is too far off', () => {
    const later = (hours: number, change: Partial<FormState> = {}) => buildOptions(form({ startMode: 'at', startValue: toDateTimeInputValue(NOW + hours * 3600_000), wait: true, ...change }), NOW);
    expect(expectOk(later(24)).options.startAt).toBe(NOW + 24 * 3600_000);
    expect(later(25)).toMatchObject({ ok: false, errors: [expect.stringContaining('up to 24 hours')] });
    expect(later(-1)).toMatchObject({ ok: false, errors: [expect.stringContaining('has passed')] });
    expect(later(25, { wait: false }).ok).toBe(true);
    expect(later(25, { startMode: 'now' }).ok).toBe(true);
  });

  it('uses the chosen start time and a finish-by after it', () => {
    const startAt = NOW + 3 * 3600_000;
    const finishBy = startAt + 9 * 3600_000;
    const { options } = expectOk(
      buildOptions(
        form({
          startMode: 'at',
          startValue: toDateTimeInputValue(startAt),
          timeLimit: 'finishBy',
          finishByValue: toDateTimeInputValue(finishBy),
        }),
        NOW,
      ),
    );
    expect(options.startAt).toBe(startAt);
    expect(options.finishBy).toBe(finishBy);
  });

  it('sends a time budget in seconds, and never together with a finish-by time', () => {
    const { options } = expectOk(buildOptions(form({ timeLimit: 'addAtMost', addAtMost: 45, finishByValue: toDateTimeInputValue(NOW + 3600_000) }), NOW));
    expect(options.addAtMost).toBe(2700);
    expect(options.finishBy).toBeUndefined();
    expect(expectOk(buildOptions(form({ timeLimit: 'addAtMost', abTest: true }), NOW)).options.addAtMost).toBeUndefined();
  });

  it('sends the level a window has of its own', () => {
    const windows = [{ start: '19:00', end: '22:00', level: 'evening' as const }, { start: '22:00', end: '07:00' }];
    expect(expectOk(buildOptions(form({ when: 'hours', windows }), NOW)).options.quietHours).toEqual(windows);
  });

  it('gives days with hours of their own those, and the usual hours to the rest of the week', () => {
    const otherDays = { days: [4, 5], windows: [{ start: '23:00', end: '09:00', level: 'silent' as const }] };
    const usual = { start: '22:00', end: '07:00', days: [0, 1, 2, 3, 6] };
    expect(expectOk(buildOptions(form({ when: 'hours', otherDays }), NOW)).options.quietHours).toEqual([usual, { ...otherDays.windows[0], days: [4, 5] }]);
    expect(expectOk(buildOptions(form({ when: 'hours', otherDays: { days: [4, 5], windows: [] } }), NOW)).options.quietHours).toEqual([usual]);
    expect(buildOptions(form({ when: 'hours', otherDays: { days: [], windows: [] } }), NOW).ok).toBe(false);
  });

  it("turns the owner's own numbers into limits, fans included", () => {
    const own = { base: 'silent' as const, changes: { accel: 3000, auxFanMax: null } };
    const { options } = expectOk(buildOptions(form({ level: 'own', own, limitAuxFan: false }), NOW));
    expect(options.level).toMatchObject({ id: 'own', accel: 3000, auxFanMax: null, travelSpeed: 120, coverFanMax: 0 });
    // The switches for the fans are not on the page then, so they must not take a limit away.
    expect(options.limitAuxFan).toBe(true);
    expect(expectOk(buildOptions(form({ level: 'night', own }), NOW)).options.level).toBe('night');
  });

  it('leaves the light on unless asked', () => {
    expect(expectOk(buildOptions(defaultForm(), NOW)).options.lightOff).toBeUndefined();
    expect(expectOk(buildOptions(form({ lightOff: true }), NOW)).options.lightOff).toBe(true);
  });

  it('rejects a finish-by time that is not after the start', () => {
    const result = buildOptions(form({ timeLimit: 'finishBy', finishByValue: toDateTimeInputValue(NOW - 60_000) }), NOW);
    expect(result).toEqual({ ok: false, errors: ['The finish-by time is before the print starts.'] });
  });

  it('asks for the missing pieces instead of guessing', () => {
    const result = buildOptions(
      form({ startMode: 'at', startValue: '', timeLimit: 'finishBy', finishByValue: '', when: 'hours', windows: [{ start: '', end: '07:00' }] }),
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
    const { options } = expectOk(
      buildOptions(
        form({
          when: 'hours',
          abTest: true,
          timeLimit: 'finishBy',
          finishByValue: toDateTimeInputValue(NOW + 3600_000),
        }),
        NOW,
      ),
    );
    expect(options.abTest).toBe(true);
    expect(options.quietHours).toBeUndefined();
    expect(options.finishBy).toBeUndefined();
  });

  it('tries every level only in a test print', () => {
    expect(expectOk(buildOptions(form({ abTest: true, abAll: true }), NOW)).options.abLevels).toEqual(['evening', 'night', 'silent']);
    expect(expectOk(buildOptions(form({ abTest: false, abAll: true }), NOW)).options.abLevels).toBeUndefined();
  });

  it('does not check options the A/B test ignores', () => {
    const result = buildOptions(
      form({ abTest: true, when: 'hours', windows: [{ start: '', end: '' }], timeLimit: 'finishBy', finishByValue: '' }),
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
