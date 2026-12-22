import { useEffect, useState } from 'react';
import { useTheme } from '../lib/hooks';
import { LOCAL_MODE } from '../printer/local';
import { PATHS } from '../lib/route';
import { CloseIcon, MenuIcon, MoonIcon, MoonMark, SunIcon } from './icons';

export const REPO_URL = 'https://github.com/cosmoh8sgrass/u1-hush';

const NAV: Array<{ path: string; label: string }> = [
  { path: PATHS.how, label: 'How it works' },
  { path: PATHS.meter, label: 'Noise meter' },
  { path: PATHS.printer, label: 'On the printer' },
  { path: PATHS.test, label: 'Test print' },
];

/** True until the page is scrolled. */
function useAtTop(): boolean {
  const [atTop, setAtTop] = useState(true);
  useEffect(() => {
    const read = (): void => setAtTop(window.scrollY < 24);
    read();
    window.addEventListener('scroll', read, { passive: true });
    return () => window.removeEventListener('scroll', read);
  }, []);
  return atTop;
}

/** `onNight` when the page opens with a night sky, which the header then lies on. */
export function Header({ path, onNight }: { path: string; onNight: boolean }) {
  const [theme, toggleTheme] = useTheme();
  const [open, setOpen] = useState(false);
  const clear = useAtTop() && onNight && !open;
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <header className={`site-header${clear ? ' site-header--clear on-night' : ''}${open ? ' site-header--open' : ''}`}>
      <div className="site-header__inner">
        <a className="brand" href={`#${PATHS.home}`} aria-current={path === PATHS.home ? 'page' : undefined}>
          <MoonMark size={26} className="brand__mark" />
          <span className="brand__name">Hush</span>
        </a>
        <nav id="site-nav" className={`site-nav${open ? ' site-nav--open' : ''}`} aria-label="Main">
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
        <div className="site-header__tools">
          <button
            type="button"
            className="icon-button theme-toggle"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to the light theme' : 'Switch to the dark theme'}
            title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
          >
            {theme === 'dark' ? <SunIcon size={20} /> : <MoonIcon size={20} />}
          </button>
          <a className="button button--primary button--header" href={`#${PATHS.quiet}`} aria-current={path === PATHS.quiet ? 'page' : undefined}>
            Quiet a file
          </a>
          <button
            type="button"
            className="icon-button menu-button"
            aria-expanded={open}
            aria-controls="site-nav"
            aria-label={open ? 'Close the menu' : 'Open the menu'}
            onClick={() => setOpen(!open)}
          >
            {open ? <CloseIcon size={22} /> : <MenuIcon size={22} />}
          </button>
        </div>
      </div>
    </header>
  );
}

const FOOTER: Array<{ title: string; links: Array<{ href: string; label: string }> }> = [
  {
    title: 'Use it',
    links: [
      { href: `#${PATHS.quiet}`, label: 'Quiet a file' },
      { href: `#${PATHS.meter}`, label: 'Noise meter' },
      { href: `#${PATHS.test}`, label: 'Test print' },
      { href: `#${PATHS.printer}`, label: 'On the printer' },
    ],
  },
  {
    title: 'Read',
    links: [
      { href: `#${PATHS.how}`, label: 'How it works' },
      { href: `${REPO_URL}/blob/main/verify/EVIDENCE.md`, label: 'Test evidence' },
      { href: `${REPO_URL}/tree/main/docs`, label: 'Documents' },
    ],
  },
  {
    title: 'Source',
    links: [
      { href: REPO_URL, label: 'GitHub' },
      { href: `${REPO_URL}/releases`, label: 'Downloads' },
      { href: `${REPO_URL}/issues`, label: 'Report a problem' },
    ],
  },
];

export function Footer() {
  return (
    <footer className="site-footer on-night">
      <div className="site-footer__inner">
        <div className="site-footer__about">
          <span className="brand">
            <MoonMark size={26} className="brand__mark" />
            Hush
          </span>
          <p>Night mode for the Snapmaker U1. Free software under the GPL-3.0-or-later licence.</p>
        </div>
        {FOOTER.map((group) => (
          <nav key={group.title} aria-label={group.title}>
            <h2>{group.title}</h2>
            <ul>
              {group.links.map((link) => (
                <li key={link.label}>
                  <a href={link.href} rel={link.href.startsWith('#') ? undefined : 'noreferrer'}>
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ))}
        <div className="site-footer__legal">
          <p>
            No analytics, no cookies, no uploads.{' '}
            {LOCAL_MODE
              ? 'This copy runs on your computer. It connects only to your computer and to the printer address you give it.'
              : 'The page connects only to this site.'}
          </p>
          <p>Not affiliated with Snapmaker. Snapmaker and U1 are trademarks of their owner.</p>
        </div>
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
