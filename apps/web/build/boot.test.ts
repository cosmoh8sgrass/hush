import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pickLanguage } from '../src/i18n/language';
import { PATHS, parseHash } from '../src/lib/route';
import { chooseTheme } from '../src/lib/theme';

const boot = readFileSync(new URL('./boot.js', import.meta.url), 'utf8');

/** What `boot.js` leaves on the document at an address. */
function bootAt(hash: string, stored: Record<string, string> = {}, languages = ['en-US']): DOMStringMap {
  const dataset: DOMStringMap = {};
  runInNewContext(boot, { document: { documentElement: { dataset } }, location: { hash }, navigator: { languages }, localStorage: { getItem: (key: string) => stored[key] ?? null } });
  return dataset;
}

describe('boot.js', () => {
  it('hides the start page at every address the app does not open on the start page', () => {
    for (const hash of ['', '#', '#/', ...Object.values(PATHS).map((path) => `#${path}`), '#/meter?plan=x', '#nothing']) {
      expect('elsewhere' in bootAt(hash), hash).toBe(parseHash(hash).path !== PATHS.home);
    }
  });

  it('hides the English start page from exactly the readers the app has another language for', () => {
    const browsers = [['en-US'], ['de-AT', 'en'], ['zh-CN'], ['zh-Hant-TW', 'en-US'], ['fr-FR', 'de-DE', 'en'], ['fr'], ['EN-gb', 'de'], []];
    const seen = new Set<string>();
    for (const languages of browsers) {
      for (const chosen of [undefined, 'en', 'de', 'zh', 'fr', '']) {
        for (const hash of ['', '#/', '#/?lang=de', '#/?lang=en', '#/?lang=zh', '#/?lang=xx']) {
          const language = pickLanguage(hash, chosen ?? null, languages);
          seen.add(language);
          expect('elsewhere' in bootAt(hash, chosen === undefined ? {} : { 'hush-language': chosen }, languages), `${languages} ${chosen} ${hash}`).toBe(language !== 'en');
        }
      }
    }
    expect([...seen].sort()).toEqual(['de', 'en', 'zh']);
    expect(pickLanguage('', null, ['fr-FR', 'de-DE', 'en'])).toBe('de');
    expect(pickLanguage('#/?lang=zh', 'de', ['en'])).toBe('zh');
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
