import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, it } from 'vitest';
import { restartAndWait, vibrationOf } from '../src/night.js';

it('does not take what the printer says before it restarts for the answer to the restart', async () => {
  // As a busy printer in the live rig answered: ready for a moment more, gone, starting, and then what came of it.
  const answers = (last: string): Array<[number, number, string]> => [
    [700, 200, 'ready'],
    [1000, 503, ''],
    [1300, 200, 'startup'],
    [Infinity, 200, last],
  ];
  let restarted = 0;
  let last = 'ready';
  const server = createServer((request, response) => {
    if (request.url === '/printer/restart') {
      restarted = Date.now();
      response.end(JSON.stringify({ result: 'ok' }));
      return;
    }
    const [, status, state] = answers(last).find(([until]) => Date.now() - restarted < until) as [number, number, string];
    response.statusCode = status;
    response.end(JSON.stringify(status === 200 ? { result: { state, state_message: `now ${state}` } } : { error: { code: status, message: 'Klippy Host not connected' } }));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    last = 'error';
    expect(await restartAndWait(base)).toBe('now error');
    last = 'ready';
    expect(await restartAndWait(base)).toBeNull();
    expect(Date.now() - restarted).toBeGreaterThan(1300);
  } finally {
    server.close();
  }
});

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
