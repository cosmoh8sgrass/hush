import { useSyncExternalStore } from 'react';
import { parseHash } from '../lib/route';
import { en, type Texts } from './en';

/** `html` is what the document's `lang` says. The names are each language's own. */
export const LANGUAGES = {
  en: { name: 'English', html: 'en' },
  de: { name: 'Deutsch', html: 'de' },
  zh: { name: '简体中文', html: 'zh-Hans' },
} as const;
export type Language = keyof typeof LANGUAGES;

const STORAGE_KEY = 'hush-language';

const load: Record<Exclude<Language, 'en'>, () => Promise<Texts>> = {
  de: () => import('./de').then((m) => m.de),
  zh: () => import('./zh').then((m) => m.zh),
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
}

const ENGLISH: Current = { language: 'en', texts: en };
let current = ENGLISH;
const listeners = new Set<() => void>();

async function change(language: Language): Promise<void> {
  current = { language, texts: language === 'en' ? en : await load[language]() };
  for (const listener of listeners) listener();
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
