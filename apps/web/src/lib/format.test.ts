import { describe, expect, it } from 'vitest';
import {
  clockMinutes,
  formatBytes,
  clockValue,
  formatClock,
  formatClockTick,
  formatClockWithDay,
  formatCompact,
  formatDay,
  formatDuration,
  formatDurationWords,
  formatElapsed,
  fromDateTimeInputValue,
  localDayIndex,
  localDayStart,
  setTwelveHours,
  parseClock,
  plateFileName,
  quietFileName,
  slicedFileName,
  toDateTimeInputValue,
} from './format';

const IST = 330;
// 2026-12-21 22:15 IST
const START = Date.UTC(2026, 11, 21, 16, 45);

describe('formatDuration', () => {
  it('uses seconds below a minute', () => {
    expect(formatDuration(0)).toBe('0 s');
    expect(formatDuration(45.4)).toBe('45 s');
  });

  it('rounds to whole minutes and never prints 60 min', () => {
    expect(formatDuration(59.6)).toBe('1 min');
    expect(formatDuration(37 * 60 + 20)).toBe('37 min');
    expect(formatDuration(59 * 60 + 45)).toBe('1 h');
  });

  it('splits hours and minutes', () => {
    expect(formatDuration(4 * 3600 + 12 * 60)).toBe('4 h 12 min');
    expect(formatDuration(6 * 3600)).toBe('6 h');
  });

  it('formats the size of a negative duration', () => {
    expect(formatDuration(-125)).toBe('2 min');
  });
});

describe('formatDurationWords', () => {
  it('spells out units with correct plurals', () => {
    expect(formatDurationWords(37 * 60)).toBe('37 minutes');
    expect(formatDurationWords(60)).toBe('1 minute');
    expect(formatDurationWords(3600 + 5 * 60)).toBe('1 hour 5 minutes');
    expect(formatDurationWords(2 * 3600)).toBe('2 hours');
  });

  it('does not claim precision below half a minute', () => {
    expect(formatDurationWords(12)).toBe('less than a minute');
  });
});

describe('formatElapsed', () => {
  it('prints minutes and seconds, then hours', () => {
    expect(formatElapsed(0)).toBe('0:00');
    expect(formatElapsed(305)).toBe('5:05');
    expect(formatElapsed(3930)).toBe('1:05:30');
  });
});

describe('clock formatting at a fixed offset', () => {
  it('prints the wall clock for the offset, not for UTC', () => {
    expect(formatClock(START, IST)).toBe('22:15');
    expect(formatClock(START, 0)).toBe('16:45');
    expect(formatClock(START, -300)).toBe('11:45');
  });

  it('reads as AM and PM where that is the custom, while the value of a time field does not change', () => {
    setTwelveHours(true);
    expect(formatClock(START, IST)).toBe('10:15\u00a0PM');
    expect(formatClock(Date.UTC(2026, 11, 21, 0, 5), 0)).toBe('12:05\u00a0AM');
    expect(formatClock(Date.UTC(2026, 11, 21, 12, 0), 0)).toBe('12:00\u00a0PM');
    expect(formatClockTick(Date.UTC(2026, 11, 21, 7, 0), 0)).toBe('7\u00a0AM');
    expect(formatClockTick(Date.UTC(2026, 11, 21, 7, 30), 0)).toBe('7:30\u00a0AM');
    expect(clockValue(START, IST)).toBe('22:15');
    setTwelveHours(false);
    expect(formatClock(START, IST)).toBe('22:15');
    expect(formatClockTick(START, IST)).toBe('22:15');
  });

  it('names the day', () => {
    expect(formatDay(START, IST)).toBe('Mon 21 Dec');
    expect(formatDay(START + 2 * 3600_000, IST)).toBe('Tue 22 Dec');
  });

  it('adds the date only when the day differs from the reference', () => {
    expect(formatClockWithDay(START + 30 * 60_000, START, IST)).toBe('22:45');
    expect(formatClockWithDay(START + 9.55 * 3600_000, START, IST)).toBe('07:48 on Tue 22 Dec');
  });

  it('gives minutes since local midnight', () => {
    expect(clockMinutes(START, IST)).toBe(22 * 60 + 15);
  });

  it('round-trips local day boundaries', () => {
    const day = localDayIndex(START, IST);
    const midnight = localDayStart(day, IST);
    expect(formatClock(midnight, IST)).toBe('00:00');
    expect(localDayIndex(midnight, IST)).toBe(day);
    expect(localDayIndex(midnight - 1, IST)).toBe(day - 1);
  });
});

describe('parseClock', () => {
  it('reads 24-hour times', () => {
    expect(parseClock('22:00')).toBe(1320);
    expect(parseClock('7:05')).toBe(425);
    expect(parseClock('00:00')).toBe(0);
  });

  it('rejects anything else', () => {
    expect(parseClock('24:00')).toBeNull();
    expect(parseClock('12:60')).toBeNull();
    expect(parseClock('noon')).toBeNull();
    expect(parseClock('')).toBeNull();
  });
});

describe('datetime-local values', () => {
  it('round-trips through the runtime zone', () => {
    const value = toDateTimeInputValue(START);
    expect(value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    expect(fromDateTimeInputValue(value)).toBe(START);
  });

  it('rejects an empty or partial value', () => {
    expect(fromDateTimeInputValue('')).toBeNull();
    expect(fromDateTimeInputValue('2026-12-21')).toBeNull();
  });
});

describe('small formatters', () => {
  it('shortens axis numbers', () => {
    expect(formatCompact(500)).toBe('500');
    expect(formatCompact(1000)).toBe('1k');
    expect(formatCompact(7500)).toBe('7.5k');
    expect(formatCompact(20000)).toBe('20k');
  });

  it('prints file sizes', () => {
    expect(formatBytes(900)).toBe('900 B');
    expect(formatBytes(832 * 1024)).toBe('832 KB');
    expect(formatBytes(184 * 1024 * 1024)).toBe('184 MB');
  });
});

describe('plateFileName', () => {
  it('names the only plate of a package after the package', () => {
    expect(plateFileName('Dragon v2_hush.gcode.3mf', 'plate_1.gcode', 1)).toBe('Dragon v2_hush.gcode');
  });

  it('adds the plate number when the package has several', () => {
    expect(plateFileName('Dragon v2_hush.gcode.3mf', 'plate_3.gcode', 2)).toBe('Dragon v2_hush_plate_3.gcode');
  });
});

describe('quietFileName', () => {
  it('adds _hush before .gcode', () => {
    expect(quietFileName('benchy.gcode')).toBe('benchy_hush.gcode');
  });

  it('keeps the double extension of a sliced 3MF', () => {
    expect(quietFileName('Dragon v2.gcode.3mf')).toBe('Dragon v2_hush.gcode.3mf');
  });

  it('keeps the case the owner used', () => {
    expect(quietFileName('PLATE.GCODE')).toBe('PLATE_hush.GCODE');
  });

  it('falls back to .gcode for an unknown name', () => {
    expect(quietFileName('print')).toBe('print_hush.gcode');
  });
});

describe('slicedFileName', () => {
  it('is the name the file had before Hush', () => {
    expect(slicedFileName(quietFileName('Dragon v2.gcode.3mf'))).toBe('Dragon v2.gcode.3mf');
    expect(slicedFileName('benchy_hush (1).gcode')).toBe('benchy.gcode');
  });

  it('never is the name of the quiet file itself', () => {
    expect(slicedFileName('benchy.gcode')).toBe('benchy_sliced.gcode');
    expect(slicedFileName('_hush.gcode')).toBe('_hush_sliced.gcode');
  });
});
