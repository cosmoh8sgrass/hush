import { useSyncExternalStore } from 'react';

/** Chromium's offer to install the page as an app. Other browsers have it in a menu of their own. */
interface InstallOffer extends Event {
  prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let offer: InstallOffer | null = null;
const listeners = new Set<() => void>();

function set(next: InstallOffer | null): void {
  offer = next;
  for (const listener of listeners) listener();
}

/** The offer comes once, early, so this runs before anything is on the screen. */
export function keepInstallOffer(): void {
  addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    set(event as InstallOffer);
  });
  addEventListener('appinstalled', () => set(null));
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Asks the browser to install the app, or null when it cannot be asked. */
export function useInstall(): (() => void) | null {
  const current = useSyncExternalStore(subscribe, () => offer, () => null);
  if (!current) return null;
  return () => {
    // An offer can be used once, whatever the answer.
    set(null);
    void current.prompt();
  };
}
