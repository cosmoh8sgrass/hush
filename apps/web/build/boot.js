// Runs before anything is painted: a stored theme would otherwise flash, and so would the start page in English
// at another address or for a reader of another language.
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
  if (language !== 'en' || !/^#?\/?(\?|$)/.test(location.hash)) dataset.elsewhere = '';
})();
