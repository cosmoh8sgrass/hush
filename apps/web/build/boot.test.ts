import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pickLanguage } from '../src/i18n/language';
import { PATHS, parseHash } from '../src/lib/route';
import { chooseTheme } from '../src/lib/theme';

const boot = readFileSync(new URL('./boot.js', import.meta.url), 'utf8');

/** As the build fills it in, with one file for each page and language, one that two of them need, and the texts of a page. */
const FILES = { ...Object.fromEntries(Object.values(PATHS).map((path) => [path, [`page${path}.js`]])), de: ['de.js', 'both.js'], zh: ['zh.js'], [`de${PATHS.quiet}`]: ['de-quiet.js', 'both.js'] };

/** What `boot.js` leaves on the document at an address, and the files it asks for. */
function start(hash: string, stored: Record<string, string>, languages: string[]): { dataset: DOMStringMap; asked: string[] } {
  const dataset: DOMStringMap = {};
  const links: { href: string }[] = [];
  runInNewContext(boot.replace("'__FILES__'", JSON.stringify(FILES)), {
    document: { documentElement: { dataset }, createElement: () => ({}), head: { append: (link: { href: string }) => links.push(link) } },
    location: { hash },
    navigator: { languages },
    localStorage: { getItem: (key: string) => stored[key] ?? null },
  });
  return { dataset, asked: links.map(({ href }) => href) };
}
const bootAt = (hash: string, stored: Record<string, string> = {}, languages = ['en-US']): DOMStringMap => start(hash, stored, languages).dataset;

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

  it('asks at once for the page the app opens there, and for its language', () => {
    for (const hash of ['', '#', '#/', '#/?ways', ...Object.values(PATHS).map((path) => `#${path}`), '#/meter?plan=a/b', '#how', '#/how/', '#nothing']) {
      const { path } = parseHash(hash);
      const page = path in FILES ? [`./page${path}.js`] : [];
      expect(start(hash, {}, ['en']).asked, hash).toEqual(page);
      expect(start(hash, {}, ['de-AT']).asked, hash).toEqual([...page, './de.js', './both.js', ...(path === PATHS.quiet ? ['./de-quiet.js'] : [])]);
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
