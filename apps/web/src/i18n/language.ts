import { useSyncExternalStore } from 'react';
import { parseHash } from '../lib/route';
import type { CommonTexts } from './common/en';
import { en, type Texts } from './en';
import { isTranslated, TRANSLATED, type Part } from './pages';
import type { FollowTexts } from './follow/en';
import type { TestTexts } from './test/en';
import type { ToolTexts } from './tool/en';

/** `html` is what the document's `lang` says. The names are each language's own. */
export const LANGUAGES = {
  en: { name: 'English', html: 'en' },
  de: { name: 'Deutsch', html: 'de' },
  zh: { name: '简体中文', html: 'zh-Hans' },
} as const;
export type Language = keyof typeof LANGUAGES;

const STORAGE_KEY = 'hush-language';

type Translated = Exclude<Language, 'en'>;

/** The texts of the pages behind the start page, by part. */
export interface Parts extends Record<Part, unknown> {
  common: CommonTexts;
  tool: ToolTexts;
  follow: FollowTexts;
  test: TestTexts;
}

const load: Record<Translated, { start: () => Promise<Texts>; parts: { [P in Part]: () => Promise<Parts[P]> } }> = {
  de: {
    start: () => import('./de').then((m) => m.de),
    parts: {
      common: () => import('./common/de').then((m) => m.de),
      tool: () => import('./tool/de').then((m) => m.de),
      follow: () => import('./follow/de').then((m) => m.de),
      test: () => import('./test/de').then((m) => m.de),
    },
  },
  zh: {
    start: () => import('./zh').then((m) => m.zh),
    parts: {
      common: () => import('./common/zh').then((m) => m.zh),
      tool: () => import('./tool/zh').then((m) => m.zh),
      follow: () => import('./follow/zh').then((m) => m.zh),
      test: () => import('./test/zh').then((m) => m.zh),
    },
  },
};

const isLanguage = (text: unknown): text is Language => typeof text === 'string' && Object.hasOwn(LANGUAGES, text);

/** What the address asks for, or else what was chosen here before, or else the first of the browser's languages that there is. */
export function pickLanguage(hash: string, chosen: string | null, browser: readonly string[]): Language {
  const asked = [parseHash(hash).query['lang'], chosen].find(isLanguage);
  return asked ?? browser.map((tag) => tag.toLowerCase().split('-')[0]).find(isLanguage) ?? 'en';
}

interface Current {
  language: Language;
  texts: Texts;
  /** Empty in English, which the pages have themselves. */
  parts: Partial<Parts>;
}

const ENGLISH: Current = { language: 'en', texts: en, parts: {} };
let current = ENGLISH;
/** What the reader asked for last. `current` follows once its texts are here. */
let wanted: Language = 'en';
/** Parts of the pages that were opened. */
const opened = new Set<Part>();
const listeners = new Set<() => void>();

async function fetched(language: Language, names: readonly Part[]): Promise<Current> {
  if (language === 'en') return ENGLISH;
  const { start, parts } = load[language];
  const [texts, ...found] = await Promise.all([start(), ...names.map((name) => parts[name]())]);
  return { language, texts, parts: Object.fromEntries(names.map((name, i) => [name, found[i]])) };
}

/** Changes everything at once, so that no page is ever half in one language. */
async function settle(): Promise<void> {
  for (;;) {
    const language = wanted;
    const names = [...opened];
    const next = await fetched(language, names).catch((error: unknown) => {
      // The page stays in the language it is in.
      if (wanted === language) wanted = current.language;
      throw error;
    });
    // Another language or another page may have been asked for in the meantime.
    if (language !== wanted || names.length !== opened.size) continue;
    current = next;
    for (const listener of listeners) listener();
    return;
  }
}

function change(language: Language): Promise<void> {
  wanted = language;
  return settle();
}

/** The texts of a page, which has to wait for them. */
export function fetchTexts(path: string): Promise<void> {
  for (const part of TRANSLATED[path] ?? []) opened.add(part);
  return settle();
}

/** Before the first picture. Says which language it is: English when the texts of another one cannot be fetched. */
export async function startLanguage(): Promise<Language> {
  let chosen: string | null = null;
  try {
    chosen = localStorage.getItem(STORAGE_KEY);
  } catch {
    // Storage can be blocked. The browser's languages still count.
  }
  const language = pickLanguage(location.hash, chosen, navigator.languages);
  if (language !== 'en') await change(language).catch(() => {});
  return current.language;
}

export async function chooseLanguage(language: Language): Promise<void> {
  try {
    localStorage.setItem(STORAGE_KEY, language);
  } catch {
    // The choice still holds for this visit.
  }
  await change(language);
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The build writes the start page in English, so that is what a browser takes over first. */
const useCurrent = (): Current => useSyncExternalStore(subscribe, () => current, () => ENGLISH);

export const useTexts = (): Texts => useCurrent().texts;
export const useLanguage = (): Language => useCurrent().language;
export const usePart = <P extends Part>(part: P): Parts[P] | undefined => useCurrent().parts[part];

/** For `hreflang`: the language of the page at a link, where it is another one than here. */
export function useLinkLanguage(): (href: string) => 'en' | undefined {
  const language = useLanguage();
  return (href) => (language === 'en' || (href.startsWith('#') && isTranslated(href.slice(1).split('?')[0] ?? '')) ? undefined : 'en');
}
