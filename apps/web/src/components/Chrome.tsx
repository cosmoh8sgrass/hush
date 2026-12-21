import { useTheme } from '../lib/hooks';
import { LOCAL_MODE } from '../printer/local';
import { PATHS } from '../lib/route';
import { MoonIcon, MoonMark, SunIcon } from './icons';

export const REPO_URL = 'https://github.com/cosmoh8sgrass/u1-hush';

const NAV: Array<{ path: string; label: string }> = [
  { path: PATHS.quiet, label: 'Quiet a file' },
  { path: PATHS.meter, label: 'Noise meter' },
  { path: PATHS.printer, label: 'On the printer' },
  { path: PATHS.how, label: 'How it works' },
];

export function Header({ path }: { path: string }) {
  const [theme, toggleTheme] = useTheme();
  return (
    <header className="site-header">
      <div className="site-header__inner">
        <a className="brand" href={`#${PATHS.home}`} aria-current={path === PATHS.home ? 'page' : undefined}>
          <MoonMark size={26} className="brand__mark" />
          <span className="brand__name">Hush</span>
        </a>
        <nav className="site-nav" aria-label="Main">
          <ul>
            {NAV.map((item) => (
              <li key={item.path}>
                <a href={`#${item.path}`} aria-current={path === item.path ? 'page' : undefined}>
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <button
          type="button"
          className="icon-button theme-toggle"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? 'Switch to the light theme' : 'Switch to the dark theme'}
          title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
        >
          {theme === 'dark' ? <SunIcon size={20} /> : <MoonIcon size={20} />}
        </button>
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="site-footer__inner">
        <p>
          Hush is free software under the GPL-3.0-or-later licence.{' '}
          <a href={REPO_URL} rel="noreferrer">
            Source code and install steps
          </a>
          .
        </p>
        <p>Not affiliated with Snapmaker. Snapmaker and U1 are trademarks of their owner.</p>
        <p>
          No analytics, no cookies, no uploads.{' '}
          {LOCAL_MODE
            ? 'This copy runs on your computer. It connects only to your computer and to the printer address you give it.'
            : 'The page connects only to this site.'}
        </p>
      </div>
    </footer>
  );
}

/** Shown on every page for as long as the URL selects the sample-data engine. */
export function SampleBanner() {
  // Dropping the query string is what leaves sample mode, so this is a full page load.
  const exitHref = `${location.pathname}${location.hash}`;
  return (
    <div className="sample-banner" role="note">
      <p>
        <strong>Sample data.</strong> The numbers on this page are invented to show the layout. They are not from a
        real print, and no file is read or written.
      </p>
      <a href={exitHref}>Leave sample data</a>
    </div>
  );
}
