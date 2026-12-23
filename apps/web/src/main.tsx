import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { App, loadOtherPages } from './App';
import { startLanguage } from './i18n/language';
import { setTwelveHours } from './lib/format';
import { keepInstallOffer } from './lib/install';
import { parseHash, PATHS } from './lib/route';
import { LOCAL_MODE } from './printer/local';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/pages.css';

keepInstallOffer();
setTwelveHours();
const root = document.getElementById('root')!;
const app = (
  <StrictMode>
    <App />
  </StrictMode>
);

const atStart = parseHash(location.hash).path === PATHS.home;
void startLanguage().then((language) => {
  // The build puts the start page of the hosted site in the document, in English. In a copy on this computer it reads a little differently.
  if (atStart && language === 'en' && root.hasChildNodes() && !LOCAL_MODE) {
    // It is hydrated after it has been painted, so that a fast line does not wait for the script either.
    requestAnimationFrame(() => setTimeout(() => hydrateRoot(root, app)));
    return;
  }
  root.replaceChildren();
  delete document.documentElement.dataset['elsewhere'];
  createRoot(root).render(app);
});

/** Once the page has settled: fetch the other pages, and keep the site for when there is no connection. */
function settle(): void {
  const later = window.requestIdleCallback ?? ((work: () => void) => setTimeout(work, 1000));
  later(() => {
    void loadOtherPages(parseHash(location.hash).path);
    // `hush ui` is on this computer already, and a kept copy would outlive an update of it.
    if (import.meta.env.PROD && !LOCAL_MODE) void navigator.serviceWorker?.register('./sw.js');
  });
}
if (document.readyState === 'complete') settle();
else window.addEventListener('load', settle, { once: true });
