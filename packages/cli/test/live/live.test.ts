import { expect, it } from 'vitest';
import { runCommand } from '@u1-hush/printer';
import { cancelPrint, printer, startPrint } from '../../../printer/test/live/rig.js';
import { hush } from '../run.js';

/** A printer started by packages/printer/test/live-rig/run.sh. What the commands do to a print is tested there. */
const PRINTER = printer('now').slice('http://'.length);

it('switches quiet mode of a running printer on and off, and says what it does', () => {
  const bare = hush(['status', '--printer', PRINTER]);
  expect(bare).toMatchObject({ code: 0, stderr: '' });
  expect(bare.stdout.split('\n').slice(0, 4)).toEqual([
    'Quiet mode: off. Hush is not on this printer yet.',
    'Nothing is printing.',
    'Limits in force: 500 mm/s and 20,000 mm/s².',
    'Chamber 31 °C. Top cover fan off. Chamber light off.',
  ]);
  const early = hush(['on', '--printer', PRINTER]);
  expect(early).toMatchObject({ code: 1, stderr: `hush: Hush is not on this printer yet. Put it there with: hush night 22:00-07:00 --printer ${PRINTER}\n` });

  hush(['night', '22:00-07:00', '--printer', PRINTER]);
  hush(['night', 'off', '--printer', PRINTER]);
  expect(hush(['on', 'silent', '--until', '07:00', '--printer', PRINTER]).stdout).toMatch(/^Quiet mode: waiting, level silent\. It starts with the first layer of the next print\. It lasts until 07:00, for every print\.\n/);
  expect(JSON.parse(hush(['off', '--until', '22:00', '--printer', PRINTER, '--json']).stdout)).toMatchObject({
    command: 'off',
    now: { quiet: { mode: 'off' }, reason: 'Loud until 22:00. Then quiet mode comes back on.' },
  });
  expect(hush(['on', 'own', '--printer', PRINTER])).toMatchObject({ code: 1, stderr: expect.stringMatching(/no limits of your own yet/) });
  expect(hush(['off', '--printer', PRINTER]).stdout).toMatch(/^Quiet mode: off\. No night hours are set\./);
});

it('says when a cancelled quiet print left the printer slow, and hush reset gives it its own limits back', async () => {
  const LEFT = printer('limits').slice('http://'.length);
  const run = (...args: string[]) => hush([...args, '--printer', LEFT]);
  expect(run('status').stdout).not.toContain('slowed down');
  // What a quiet print at Silent has set when it is cancelled. The cancelled print itself is in packages/printer.
  await runCommand(printer('limits'), 'SET_VELOCITY_LIMIT VELOCITY=170 ACCEL=1200 SQUARE_CORNER_VELOCITY=5\nSET_MAX_Z_ACCEL A=150\nSET_MAX_Z_VELOCITY V=10');
  const LOW = 'top speed 170 instead of 500 mm/s, corner speed 5 instead of 8 mm/s, bed speed 10 instead of 30 mm/s, bed acceleration 150 instead of 500 mm/s²';
  expect(run('status').stdout).toContain(`\nStill slowed down: ${LOW}. `);
  expect(run('doctor').stdout).toContain(`still slowed down by an earlier quiet print or a line in the console: ${LOW}.`);
  expect(run('reset')).toEqual({ code: 0, stderr: '', stdout: `The printer has its own limits again. Before: ${LOW}.\n` });
  expect(run('reset').stdout).toBe('The printer has its own limits. Nothing was left behind by a quiet print.\n');
  expect(run('status').stdout).toContain('Limits in force: 500 mm/s and 20,000 mm/s².');

  await startPrint(printer('limits'));
  expect(run('reset')).toMatchObject({ code: 1, stdout: '', stderr: expect.stringContaining('Nothing was changed') });
  await cancelPrint(printer('limits'));
});
