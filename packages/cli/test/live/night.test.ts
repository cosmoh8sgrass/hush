import { describe, expect, it } from 'vitest';
import { printer } from '../../../printer/test/live/rig.js';
import { hush } from '../run.js';

/** Printers started by packages/printer/test/live-rig/run.sh. What each step does to them is tested there. */
const STOCK = printer('stock').slice('http://'.length);
const LOCKED = printer('locked').slice('http://'.length);

describe('hush night', () => {
  it('sets, shows, changes, stops and removes the night hours of a printer', async () => {
    expect(hush(['night', '--printer', STOCK]).stdout).toMatch(/not on this printer yet/);

    const set = hush(['night', '22:00-07:00', '--level', 'evening', '--printer', STOCK]);
    expect(set.stderr).toBe('');
    expect(set.stdout).toMatch(/Night hours: every day 22:00 to 07:00 evening\./);
    expect(set.stdout).toMatch(/Changed on the printer: hush\.cfg, printer\.cfg\. The file as it was is kept there as printer\.cfg\.before-hush\./);

    // New hours without a level keep the level.
    const change = JSON.parse(hush(['night', '21:15-06:30', '--printer', STOCK, '--json']).stdout) as Record<string, unknown>;
    expect(change).toMatchObject({ command: 'night', action: 'set', restarted: false, written: ['hush.cfg'], status: { hours: '21:15-06:30=evening' } });

    // The hours come from the printer, and the clock it goes by is this computer's.
    const show = JSON.parse(hush(['night', '--printer', STOCK, '--json']).stdout) as { status: { clock: string; hours: string } };
    expect(show.status.hours).toBe('21:15-06:30=evening');
    const now = new Date();
    const [day, clock] = show.status.clock.split(' ') as [string, string];
    expect(day).toBe(now.toLocaleDateString('en', { weekday: 'short' }));
    const [h, m] = clock.split(':').map(Number) as [number, number];
    const apart = Math.abs(((h * 60 + m - now.getHours() * 60 - now.getMinutes() + 2160) % 1440) - 720);
    expect(apart).toBeLessThan(3);

    // Several windows, other hours at the weekend.
    const week = hush(['night', '19:00-22:00=evening,22:00-07:00=silent', 'fri-sat', '23:00-09:00', '--printer', STOCK]);
    expect(week.stdout).toMatch(/Night hours: Sun to Thu 19:00 to 22:00 evening, 22:00 to 07:00 silent\. Fri and Sat 23:00 to 09:00 evening\./);

    // Limits of your own for one part of the night, then the light alone: the hours stay.
    expect(hush(['night', '19:00-22:00=own', '22:00-07:00=silent', '--travel', '250', '--accel', '3000', '--printer', STOCK]).stdout).toMatch(/Your own limits: 250 mm\/s top speed, 3000 mm\/s² acceleration, the rest as night\./);
    const dark = JSON.parse(hush(['night', '--light-off', '--printer', STOCK, '--json']).stdout) as Record<string, unknown>;
    expect(dark).toMatchObject({ status: { hours: '19:00-22:00=own,22:00-07:00=silent', own: { base: 'night', velocity: 250, accel: 3000 }, lightOff: true } });

    expect(hush(['night', 'off', '--printer', STOCK]).stdout).toMatch(/Night hours: none/);
    expect(hush(['night', 'remove', '--printer', STOCK]).stdout).toMatch(/Taken off the printer: the include line in printer\.cfg, hush\.cfg\./);
    const gone = hush(['night', 'off', '--printer', STOCK]);
    expect(gone.code).toBe(1);
    expect(gone.stderr).toMatch(/^hush: Hush is not on this printer/);
  });

  it('says which switch a locked printer needs', () => {
    const run = hush(['night', '22:00-07:00', '--printer', LOCKED]);
    expect(run.code).toBe(1);
    expect(run.stderr).toMatch(/Advanced Mode/);
  });
});
