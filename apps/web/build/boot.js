// Runs before anything is painted: a stored theme and an address other than the start page would otherwise flash.
(() => {
  const { dataset } = document.documentElement;
  try {
    const theme = localStorage.getItem('hush-theme');
    if (theme === 'dark' || theme === 'light') dataset.theme = theme;
  } catch {
    // Storage can be blocked. The system theme still applies.
  }
  if (!/^#?\/?$/.test(location.hash)) dataset.elsewhere = '';
})();
