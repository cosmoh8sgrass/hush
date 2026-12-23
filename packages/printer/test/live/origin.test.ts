import { expect, it } from 'vitest';
import { originProblem } from '../../src/index.js';
import { printer, ready } from './rig.js';

/** `originProblem` tells owners how to open the page. The printer's own Moonraker has the last word on it. */
it.each([
  'http://localhost:4874',
  'http://127.0.0.1:4874',
  'http://192.168.1.20:4874',
  'http://10.0.0.7:4874',
  'http://172.20.0.3:4874',
  'http://nas.local',
  'http://nas.lan',
  'http://nas.local:4874',
  'http://nas.lan:4874',
  'http://nas:4874',
  'http://nas',
])('knows whether the printer answers a page opened at %s', async (origin) => {
  const base = printer('stock');
  await ready(base);
  const { headers } = await fetch(`${base}/server/info`, { headers: { Origin: origin } });
  expect(headers.get('access-control-allow-origin')).toBe(originProblem(origin) === null ? origin : null);
});
