import { describe, expect, it } from 'vitest';
import { editWords } from './edits';

const words = (sliced: string | null, quiet: string, slicedFeed: number | null = null): string => editWords({ line: 1, sliced, quiet, slicedFeed }).words;

describe('a changed line in words', () => {
  it('says from what speed to what, also when the sliced line leaves the speed to an earlier one', () => {
    expect(words('G1 X60 Y60 F30000', 'G1 X60 Y60 F12000', 30000)).toBe('Speed 500 → 200 mm/s');
    expect(words('G1 X100 E1.5', 'G1 X100 E1.5 F8400', 18000)).toBe('Speed 300 → 140 mm/s');
    expect(words('G1 X100 E1.5', 'G1 X100 E1.5 F8400')).toBe('Speed 140 mm/s');
    expect(words('G1 E-.8', 'G1 E-.8 F1800', 1800)).toBe('Its own speed again, 30 mm/s');
  });

  it('names every other kind of line Hush changes or adds', () => {
    expect(words('SET_VELOCITY_LIMIT ACCEL=10000 ACCEL_TO_DECEL=5000', 'SET_VELOCITY_LIMIT ACCEL=2500 ACCEL_TO_DECEL=1250')).toBe('Acceleration 10,000 → 2,500 mm/s²');
    expect(words(null, 'SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=4.5')).toBe('Speed through corners 4.5 mm/s');
    expect(words(null, 'SET_VELOCITY_LIMIT VELOCITY=200')).toBe('Top speed 200 mm/s, for the tool change');
    expect(words(null, 'SET_VELOCITY_LIMIT VELOCITY=500')).toBe('Top speed 500 mm/s, as before it');
    expect(words(null, 'SET_MAX_Z_ACCEL A=200')).toBe('Bed acceleration 200 mm/s²');
    expect(words('M106 P2 S178', 'M106 P2 S127')).toBe('Side fan 70 → 50 %');
    expect(words('SET_PURIFIER_MODE MODE=1 DESIRE_TEMP=42 ALARM_TEMP=48 FAN_SPEED=0.6 DELAY_OFF=0', 'SET_PURIFIER_MODE MODE=1 DESIRE_TEMP=42 ALARM_TEMP=48 FAN_SPEED=0.3 DELAY_OFF=0')).toBe('Top cover fan 60 → 30 %');
    expect(words(null, 'SET_LED LED=cavity_led WHITE=0')).toBe('Chamber light off');
    expect(words('M73 P33 R9', 'M73 P41 R12')).toBe('Progress and time left on the screen');
  });
});
