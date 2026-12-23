import { expect, it } from 'vitest';
import { printer } from '../../../printer/test/live/rig.js';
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
