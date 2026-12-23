import { nowOf } from '@u1-hush/printer';
import { expect, it } from 'vitest';
import { nowText } from '../src/commands/live.js';
import { hush } from './run.js';

it.each([
  [['on', 'loud', '--printer', '192.168.1.50'], /"loud" is not a level/],
  [['on', 'night', 'silent', '--printer', '192.168.1.50'], /"silent" is not part of hush on/],
  [['on', '--until', '7', '--printer', '192.168.1.50'], /--until "7" is not a time/],
  [['off', 'night', '--printer', '192.168.1.50'], /"night" is not part of hush off/],
  [['status', '--until', '07:00', '--printer', '192.168.1.50'], /--until goes with hush on and hush off/],
  [['status', '--for', '1h', '--printer', '192.168.1.50'], /--for goes with hush on and hush off/],
  [['on', '--for', 'soon', '--printer', '192.168.1.50'], /--for "soon" is not a length of time/],
  [['on', '--for', '24h', '--printer', '192.168.1.50'], /less than a day/],
  [['on', '--for', '1h', '--until', '07:00', '--printer', '192.168.1.50'], /Use one of them/],
  [['off'], /hush off needs the printer's address/],
])('refuses %j before it talks to a printer', (args, message) => {
  const run = hush(args);
  expect(run.code).toBe(2);
  expect(run.stderr).toMatch(message);
});

it('says during the print that the filament will be unloaded at its end, and not when there is none to unload', () => {
  const status = (end_unload_filament: boolean[]) =>
    nowText(
      nowOf({
        print_stats: { state: 'printing', filename: 'a.gcode' },
        print_task_config: { extruders_used: [true, true, false, false], filament_soft: [false, false, false, false], end_unload_filament },
      }),
    ).join('\n');
  expect(status([true, true, true, false])).toContain('When it ends the printer unloads 2 filaments: heating, the part fan at full speed');
  expect(status([false, false, true, false])).not.toContain('unloads');
});
