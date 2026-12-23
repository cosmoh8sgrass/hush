import { describe, expect, it } from 'vitest';
import { printer } from '../../../printer/test/live/rig.js';
import { hush, workDir } from '../run.js';

/** Printers started by packages/printer/test/live-rig/run.sh. */
const STOCK = printer('stock').slice('http://'.length);
const LOCKED = printer('locked').slice('http://'.length);

interface Finding {
  about: string;
  verdict: string;
  text: string;
}

function look(printer: string): Record<string, Finding> {
  const dir = workDir();
  const run = hush(['doctor', '--json', '--printer', printer], dir, { APPDATA: dir, XDG_CONFIG_HOME: dir, HOME: dir });
  expect(run.stderr).toBe('');
  return Object.fromEntries((JSON.parse(run.stdout) as { findings: Finding[] }).findings.map((one) => [one.about, one]));
}

/** Every file in the printer's configuration folder with its size and time: a doctor only looks. */
async function configFiles(printer: string): Promise<string> {
  return (await fetch(`http://${printer}/server/files/list?root=config`)).text();
}

describe('hush doctor, with a printer', () => {
  it('sees a printer without Hush, one with it, and changes nothing on either', async () => {
    const before = await configFiles(STOCK);
    expect(look(STOCK)).toMatchObject({ Printer: { verdict: 'ok' }, Macros: { verdict: 'note' } });
    expect(await configFiles(STOCK)).toBe(before);

    expect(hush(['night', '22:00-07:00', '--printer', STOCK]).code).toBe(0);
    const during = await configFiles(STOCK);
    const found = look(STOCK);
    expect(found).toMatchObject({ Macros: { verdict: 'ok' }, 'Printer clock': { verdict: 'ok' }, 'Night hours': { verdict: 'ok' } });
    expect(found['Night hours']?.text).toBe('every day 22:00 to 07:00 night.');
    expect(await configFiles(STOCK)).toBe(during);
    expect(hush(['night', 'remove', '--printer', STOCK]).code).toBe(0);
  });

  it('says that Advanced Mode is off on a locked printer', () => {
    expect(look(LOCKED).Macros).toMatchObject({ verdict: 'note', text: 'Hush is not on the printer, and Advanced Mode is off.' });
  });
});
