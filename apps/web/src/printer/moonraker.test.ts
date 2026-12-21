import { describe, expect, it } from 'vitest';
import { answersSince, printerBase } from './moonraker';

describe('printerBase', () => {
  it("adds Moonraker's port to a bare address", () => {
    expect(printerBase(' 192.168.1.42 ')).toEqual({ ok: true, base: 'http://192.168.1.42:7125' });
    expect(printerBase('U1.local')).toEqual({ ok: true, base: 'http://u1.local:7125' });
  });

  it('keeps a port and drops a path the owner pasted', () => {
    expect(printerBase('http://192.168.1.42:80/#/')).toEqual({ ok: true, base: 'http://192.168.1.42:80' });
  });

  it('refuses what cannot be a printer address', () => {
    expect(printerBase('').ok).toBe(false);
    expect(printerBase('https://192.168.1.42').ok).toBe(false);
    expect(printerBase('my printer').ok).toBe(false);
    expect(printerBase('192.168.1.42:99999').ok).toBe(false);
  });
});

describe('answersSince', () => {
  it("keeps the printer's answer lines after the command, without the console prefix", () => {
    const entries = [
      { message: '// Hush: off.', time: 10, type: 'response' },
      { message: 'HUSH_STATUS', time: 20, type: 'command' },
      { message: '// Hush: night is ON.\n// 200 mm/s top speed.', time: 21, type: 'response' },
    ];
    expect(answersSince(entries, 15)).toEqual(['Hush: night is ON.', '200 mm/s top speed.']);
  });
});
