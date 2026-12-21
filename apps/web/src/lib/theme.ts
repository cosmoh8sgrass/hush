export type Theme = 'dark' | 'light';

const STORAGE_KEY = 'hush-theme';

function readStored(): Theme | null {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value === 'dark' || value === 'light' ? value : null;
  } catch {
    // Storage can be blocked (private mode, strict settings). The system theme still applies.
    return null;
  }
}

export function systemTheme(): Theme {
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

/** The owner's explicit choice, or the system setting when they have not made one. */
export function currentTheme(): Theme {
  return readStored() ?? systemTheme();
}

/** Stamp an explicit choice on the document. Without one, CSS follows `prefers-color-scheme`. */
export function applyStoredTheme(): void {
  const stored = readStored();
  if (stored) document.documentElement.dataset['theme'] = stored;
}

export function chooseTheme(theme: Theme): void {
  document.documentElement.dataset['theme'] = theme;
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // The choice still holds for this visit.
  }
}
