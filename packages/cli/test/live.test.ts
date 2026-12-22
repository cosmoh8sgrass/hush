import { expect, it } from 'vitest';
import { hush } from './run.js';

it.each([
  [['on', 'loud', '--printer', '192.168.1.50'], /"loud" is not a level/],
  [['on', 'night', 'silent', '--printer', '192.168.1.50'], /"silent" is not part of hush on/],
  [['on', '--until', '7', '--printer', '192.168.1.50'], /--until "7" is not a time/],
  [['off', 'night', '--printer', '192.168.1.50'], /"night" is not part of hush off/],
  [['status', '--until', '07:00', '--printer', '192.168.1.50'], /--until goes with hush on and hush off/],
  [['off'], /hush off needs the printer's address/],
])('refuses %j before it talks to a printer', (args, message) => {
  const run = hush(args);
  expect(run.code).toBe(2);
  expect(run.stderr).toMatch(message);
});
