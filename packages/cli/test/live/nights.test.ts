import { expect, it } from 'vitest';
import { cancelPrint, printer, ready, startPrint, wait } from '../../../printer/test/live/rig.js';
import { hush } from '../run.js';

/** A printer from packages/printer/test/live-rig. How its record is read is tested there. */
const PRINTER = printer('nights');

it('hush nights reads the record of a live printer', async () => {
  await ready(PRINTER);
  await startPrint(PRINTER);
  await wait(3000);
  await cancelPrint(PRINTER);
  const answer = hush(['nights', '--printer', PRINTER, '--quiet-hours', '00:00-24:00', '--json']);
  expect(answer).toMatchObject({ code: 0, stderr: '' });
  const { hours, prints, others, brief, clockAhead } = JSON.parse(answer.stdout) as { hours: string; prints: unknown[]; others: number; brief: number; clockAhead: number };
  expect({ hours, others, clockAhead }).toEqual({ hours: '00:00-24:00=night', others: 0, clockAhead: 0 });
  // The print of a moment ago is too short to count as one of a night, and is said to be left out.
  expect(prints.length + brief).toBeGreaterThan(0);
  expect(hush(['nights', '--printer', PRINTER, '--quiet-hours', '00:00-24:00']).stdout).toMatch(/spent less than a minute in them/);
  expect(hush(['nights', '--printer', PRINTER])).toMatchObject({ code: 2, stderr: expect.stringContaining('This printer has no night hours') as string });
});
