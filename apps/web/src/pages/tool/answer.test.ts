import { ownLimits, type Preview } from '@u1-hush/core';
import { describe, expect, it } from 'vitest';
import type { EngineOptions } from '../../engine';
import { answerOf, fileKey, fullSpeedStart, learn, previewOf, shownDelay, type KnownTimes } from './answer';

const at = (hour: number, minute = 0): number => Date.UTC(2026, 11, 22, hour, minute);
const HOUR = 3600;
/** Half past, so that no layer ends on the minute the quiet hours begin. */
const NIGHT = { start: '22:30', end: '07:00' };
const options = (more: Partial<EngineOptions> = {}): EngineOptions => ({ level: 'night', startAt: at(20), utcOffsetMinutes: 0, marginMinutes: 0, protectSurface: false, limitAuxFan: true, limitCoverFan: true, ...more });

/** Twelve layers of an hour each, which take a quarter longer at Night and half as long again at Silent. `jolts`: in a layer as sliced and at Night. */
function known(plate = 'plate', jolts: [number, number] = [0, 0]): KnownTimes {
  const layers = (seconds: number): number[] => new Array<number>(12).fill(seconds);
  let times = learn({}, { plate, sliced: { lead: 0, normal: layers(HOUR), tail: 0, hardStarts: layers(jolts[0]) } });
  for (const protectSurface of [false, true]) {
    for (const [level, seconds] of [['silent', 5400], ['night', 4500], ['evening', 3900]] as const) {
      times = learn(times, { plate, level, protectSurface, limitAuxFan: true, limitCoverFan: true, quiet: { quiet: layers(seconds), quietTail: 0, hardStarts: layers(level === 'night' ? jolts[1] : 0) } });
    }
  }
  return times;
}

const plan = (more: Partial<EngineOptions> = {}): Preview => {
  const preview = previewOf(known(), 'plate', options(more));
  if (!preview) throw new Error('nothing planned');
  return preview;
};
const say = (more: Partial<EngineOptions> = {}): string => {
  const { lead, done, follow } = answerOf(plan(more), options(more));
  return `${lead} ${done} ${follow}`;
};

describe('previewOf', () => {
  it('waits for the level it needs', () => {
    const sliced = learn({}, { plate: 'plate', sliced: { lead: 0, normal: [60], tail: 0, hardStarts: [9] } });
    expect(previewOf(sliced, 'plate', options())).toBeNull();
    const evening = learn(sliced, { plate: 'plate', level: 'evening', protectSurface: false, limitAuxFan: true, limitCoverFan: true, quiet: { quiet: [70], quietTail: 0, hardStarts: [0] } });
    expect(previewOf(evening, 'plate', options())).toBeNull();
    expect(previewOf(evening, 'plate', options({ level: 'evening' }))?.after).toBe(70);
    // The same level with other walls protected takes another time, which is not known yet.
    expect(previewOf(evening, 'plate', options({ level: 'evening', protectSurface: true }))).toBeNull();
    expect(previewOf(evening, 'other', options({ level: 'evening' }))).toBeNull();
  });
});

describe('jolts', () => {
  const times = known('plate', [500, 3]);
  const seen = (more: Partial<EngineOptions>): [Preview, string] => {
    const preview = previewOf(times, 'plate', options(more)) as Preview;
    return [preview, answerOf(preview, options(more)).follow];
  };

  it('are counted in the quiet layers alone', () => {
    // 20:00 to 22:30 as sliced: layers one to three, the third of which runs into the quiet hours.
    const [preview, said] = seen({ quietHours: [NIGHT] });
    const quiet = preview.stretches.filter((stretch) => stretch.quiet).reduce((sum, stretch) => sum + stretch.lastLayer - stretch.firstLayer + 1, 0);
    expect(quiet).toBeGreaterThan(0);
    expect(quiet).toBeLessThan(12);
    expect(preview.hardStarts).toEqual({ before: quiet * 500, after: quiet * 3 });
    expect(said).toContain(`${(quiet * 500).toLocaleString('en-US')} jolts become ${quiet * 3}.`);
  });

  it('are left out while limits are loosened, until the file has been simulated', () => {
    const [preview, said] = seen({ addAtMost: HOUR });
    expect(preview.loosened).toBe(true);
    expect(preview.hardStarts).toBeNull();
    expect(said).not.toContain('jolts');
  });
});

describe('own limits', () => {
  const own = ownLimits('night', { accel: 3000 });

  it('are planned with their own times, not those of other own limits', () => {
    const times = learn(known(), { plate: 'plate', level: own, protectSurface: false, limitAuxFan: true, limitCoverFan: true, quiet: { quiet: new Array<number>(12).fill(4200), quietTail: 0, hardStarts: new Array<number>(12).fill(0) } });
    const preview = previewOf(times, 'plate', options({ level: own }));
    expect(preview?.after).toBe(12 * 4200);
    expect(answerOf(preview as Preview, options({ level: own })).lead).toBe('Your own limits all the way,');
    expect(previewOf(times, 'plate', options({ level: ownLimits('night', { accel: 3500 }) }))).toBeNull();
  });
});

describe('answerOf', () => {
  it('says when a fully quiet print is done and how much later that is', () => {
    expect(say()).toBe('Night mode all the way, done at 11:00. 3 hours later than as sliced.');
  });

  it('names the quiet stretch of a print that runs through the night', () => {
    expect(say({ quietHours: [NIGHT] })).toBe('Quiet from 22:00 to 08:00, done at 10:00. 2 hours later than as sliced.');
  });

  it('says from when, or until when, if the print ends or begins in the quiet hours', () => {
    expect(say({ quietHours: [{ start: '02:30', end: '12:00' }] })).toBe('Quiet from 02:00, done at 09:30. 1 hour 30 minutes later than as sliced.');
    expect(say({ quietHours: [{ start: '19:00', end: '20:30' }] })).toBe('Quiet until 21:15, done at 08:15. 15 minutes later than as sliced.');
  });

  it('adds up several stretches', () => {
    expect(say({ quietHours: [{ start: '21:30', end: '21:40' }, { start: '03:30', end: '03:40' }] })).toBe('Quiet for 2 h 30 min, done at 08:30. 30 minutes later than as sliced.');
  });

  it('says so when nothing is slowed', () => {
    expect(say({ quietHours: [{ start: '12:00', end: '13:00' }] })).toBe('Full speed all the way, done at 08:00. It never runs into your quiet hours, so nothing is slowed.');
  });

  it('keeps to the finish-by time, or says that nothing can', () => {
    expect(say({ level: 'silent', finishBy: at(35, 30) })).toContain('Silent would miss 11:30 on Wed 23 Dec, so it is loosened, just enough.');
    expect(say({ level: 'silent', finishBy: at(31, 30) })).toContain('Too long to be done by 07:30 on Wed 23 Dec, even as sliced.');
    expect(say({ level: 'night', finishBy: at(36) })).toContain('In time for 12:00 on Wed 23 Dec.');
  });

  it('keeps to the time an owner allows, and mentions it only when that changes something', () => {
    const tight = plan({ level: 'silent', addAtMost: 2 * HOUR });
    expect(tight.loosened).toBe(true);
    expect(tight.after - tight.before).toBeLessThanOrEqual(2 * HOUR);
    expect(say({ level: 'silent', addAtMost: 2 * HOUR })).toContain('Silent would add more than 2 hours, so it is loosened, just enough.');
    expect(say({ level: 'evening', addAtMost: 2 * HOUR })).not.toContain('loosened');
  });

  it('says when one level hands over to the next', () => {
    const quietHours = [{ start: '20:30', end: '23:30', level: 'evening' as const }, { start: '23:30', end: '12:00' }];
    expect(say({ level: 'silent', quietHours })).toMatch(/^Quiet all the way, done at 1\d:\d\d\. .* later than as sliced\. Evening, then Silent from 23:\d\d\.$/);
  });

  it('counts the delay between the times it shows', () => {
    const preview = { ...plan(), before: 60 * 60 + 5, after: 70 * 60 + 58 };
    expect(shownDelay(preview, at(20))).toBe(600);
    // 10 min 5 s more, but the clock goes from 21:00 to 21:11.
    expect(shownDelay({ ...preview, before: 60 * 60 + 58, after: 71 * 60 + 3 }, at(20))).toBe(660);
  });
});

describe('fileKey', () => {
  const key = (more: Partial<EngineOptions>, startsNow = true): string | null => fileKey(options(more), [plan(more)], startsNow);

  it('waits until every plate is planned', () => {
    expect(fileKey(options(), [plan(), null], true)).toBeNull();
    expect(fileKey(options(), [], true)).toBeNull();
  });

  it('stays the same while a print that starts now keeps its quiet layers', () => {
    const quietHours = [NIGHT];
    expect(key({ quietHours, startAt: at(20, 10) })).toBe(key({ quietHours, startAt: at(20, 15) }));
    expect(key({ quietHours, startAt: at(20, 10) })).not.toBe(key({ quietHours, startAt: at(21, 40) }));
    expect(key({ startAt: at(20) })).toBe(key({ startAt: at(21) }));
  });

  it('changes with a start the owner has set, because the file names it', () => {
    const quietHours = [NIGHT];
    expect(key({ quietHours, startAt: at(20, 10) }, false)).not.toBe(key({ quietHours, startAt: at(20, 15) }, false));
  });

  it('is made again as the start moves on when limits are loosened to be in time', () => {
    const tight = { level: 'silent' as const, finishBy: at(35, 30) };
    expect(key({ ...tight, startAt: at(20, 11) })).toBe(key({ ...tight, startAt: at(20, 14) }));
    expect(key({ ...tight, startAt: at(20, 11) })).not.toBe(key({ ...tight, startAt: at(20, 16) }));
  });

  it('changes with every other option', () => {
    const keys = [{}, { level: 'silent' as const }, { protectSurface: true }, { abTest: true }, { abTest: true, abLevels: ['evening' as const, 'silent' as const] }, { quietHours: [NIGHT] }, { finishBy: at(40) }, { addAtMost: HOUR }, { lightOff: true }, { force: true }].map((more) => key(more));
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('fullSpeedStart', () => {
  const quietHours = [NIGHT];
  const start = (more: Partial<EngineOptions>, now: number): number | null => {
    const asked = options({ quietHours, ...more });
    return fullSpeedStart(plan(asked), asked, now, (startAt) => previewOf(known(), 'plate', { ...asked, startAt }));
  };

  it('finds the last start that ends before the quiet hours, margin included', () => {
    expect(start({}, at(6))).toBe(at(10, 25));
    expect(start({ marginMinutes: 10 }, at(6))).toBe(at(10, 15));
  });

  it('says nothing when that time is past, or when nothing is slowed anyway', () => {
    expect(start({}, at(12))).toBeNull();
    expect(start({ startAt: at(8) }, at(6))).toBeNull();
  });
});
