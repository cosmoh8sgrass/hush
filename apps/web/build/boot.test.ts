import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PATHS, parseHash } from '../src/lib/route';
import { chooseTheme } from '../src/lib/theme';

const boot = readFileSync(new URL('./boot.js', import.meta.url), 'utf8');

/** What `boot.js` leaves on the document at an address. */
function bootAt(hash: string, stored: Record<string, string> = {}): DOMStringMap {
  const dataset: DOMStringMap = {};
  runInNewContext(boot, { document: { documentElement: { dataset } }, location: { hash }, localStorage: { getItem: (key: string) => stored[key] ?? null } });
  return dataset;
}

describe('boot.js', () => {
  it('hides the start page at every address the app does not open on the start page', () => {
    for (const hash of ['', '#', '#/', ...Object.values(PATHS).map((path) => `#${path}`), '#/meter?plan=x', '#nothing']) {
      expect('elsewhere' in bootAt(hash), hash).toBe(parseHash(hash).path !== PATHS.home);
    }
  });

  describe('a chosen theme', () => {
    const stored: Record<string, string> = {};
    beforeEach(() => {
      vi.stubGlobal('localStorage', { setItem: (key: string, value: string) => (stored[key] = value) });
      vi.stubGlobal('document', { documentElement: { dataset: {} } });
    });
    afterEach(() => vi.unstubAllGlobals());

    it('is back at the next visit', () => {
      chooseTheme('light');
      expect(bootAt('', stored)['theme']).toBe('light');
      chooseTheme('dark');
      expect(bootAt('', stored)['theme']).toBe('dark');
      expect(bootAt('')['theme']).toBeUndefined();
    });
  });
});
