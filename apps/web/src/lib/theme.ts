export type Theme = 'dark' | 'light';

const STORAGE_KEY = 'hush-theme';

export function systemTheme(): Theme {
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

/** The owner's explicit choice, or the system setting when they have not made one. */
export function currentTheme(): Theme {
  const chosen = document.documentElement.dataset['theme'];
  return chosen === 'dark' || chosen === 'light' ? chosen : systemTheme();
}

const listeners = new Set<() => void>();

/** Calls back when the theme may have changed. The system's own changes count until the owner has chosen. */
export function onThemeChange(listener: () => void): () => void {
  const media = matchMedia('(prefers-color-scheme: light)');
  media.addEventListener('change', listener);
  listeners.add(listener);
  return () => {
    media.removeEventListener('change', listener);
    listeners.delete(listener);
  };
}

/** Stamps the choice on the document, where `build/boot.js` puts it at the next visit. Without one, CSS follows the system. */
export function chooseTheme(theme: Theme): void {
  document.documentElement.dataset['theme'] = theme;
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // The choice still holds for this visit.
  }
  for (const listener of listeners) listener();
}
