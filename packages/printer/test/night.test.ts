import { expect, it } from 'vitest';
import { vibrationOf } from '../src/night.js';

it('tells a printer that never ran the vibration calibration from one that did', () => {
  // As the firmware's own phase_stepping_calibrate.py answers: see test S7 in firmware/test/run_tests.py.
  const fresh = { state: 'idle', error: '', auto_enable: true, calibration_valid: false };
  expect(vibrationOf(fresh)).toBe('uncalibrated');
  expect(vibrationOf({ ...fresh, calibration_valid: true })).toBe('on');
  expect(vibrationOf({ ...fresh, calibration_valid: true, auto_enable: false })).toBe('off');
  // Firmware before 2.2.0 has no such object, and Klipper then answers with an empty status or none.
  expect(vibrationOf({})).toBeNull();
  expect(vibrationOf(undefined)).toBeNull();
});
