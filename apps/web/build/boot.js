// Runs before anything is painted: a stored theme would otherwise flash, and so would the start page in English
// at another address or for a reader of another language. It also asks for the code of the page at this address,
// which would otherwise wait until the first script has run.
(() => {
  const { dataset } = document.documentElement;
  let chosen;
  try {
    const theme = localStorage.getItem('hush-theme');
    if (theme === 'dark' || theme === 'light') dataset.theme = theme;
    chosen = localStorage.getItem('hush-language');
  } catch {
    // Storage can be blocked. The system theme still applies.
  }
  // As `pickLanguage` in src/i18n/language.ts, which has the test that holds the two together.
  const known = (tag) => /^(en|de|zh)$/.exec(tag)?.[0];
  const asked = known(/[?&]lang=(\w*)/.exec(location.hash)?.[1]) ?? known(chosen);
  const language = asked ?? navigator.languages.map((tag) => known(tag.toLowerCase().split('-')[0])).find(Boolean) ?? 'en';
  // As `parseHash` in src/lib/route.ts, held to it by the same test.
  const path = `/${/^#?\/?([^?]*?)\/*(\?|$)/.exec(location.hash)[1]}`;
  if (language !== 'en' || path !== '/') dataset.elsewhere = '';

  const files = '__FILES__';
  for (const file of new Set([path, language, language + path].flatMap((key) => files[key] ?? []))) {
    const link = document.createElement('link');
    link.href = `./${file}`;
    link.crossOrigin = '';
    if (file.endsWith('.css')) Object.assign(link, { rel: 'preload', as: 'style' });
    else link.rel = 'modulepreload';
    // The start page needs only its language: the rest is for the page that most visitors open next.
    if (path === '/' && !files[language]?.includes(file)) link.fetchPriority = 'low';
    document.head.append(link);
  }
})();
