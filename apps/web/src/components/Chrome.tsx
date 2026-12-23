import { useEffect, useState } from 'react';
import { chooseLanguage, LANGUAGES, useLanguage, useLinkLanguage, useTexts, type Language } from '../i18n/language';
import { isTranslated } from '../i18n/pages';
import { useTheme } from '../lib/hooks';
import { LOCAL_MODE } from '../printer/local';
import { PATHS } from '../lib/route';
import { CloseIcon, MenuIcon, MoonIcon, MoonMark, SunIcon } from './icons';

export const REPO_URL = 'https://github.com/cosmoh8sgrass/u1-hush';

const NAV = ['how', 'proof', 'meter', 'printer', 'test'] as const;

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

/** On a page that is in English only, choosing another language leads to the start page. */
function LanguageChoice({ path }: { path: string }) {
  const { header } = useTexts();
  const language = useLanguage();
  return (
    <label className="language">
      <span className="sr-only">{header.language}</span>
      <select
        value={language}
        onChange={(event) => {
          const wanted = event.currentTarget.value as Language;
          void chooseLanguage(wanted).then(() => {
            if (wanted !== 'en' && !isTranslated(path)) location.hash = PATHS.home;
          });
        }}
      >
        {Object.entries(LANGUAGES).map(([id, { name, html }]) => (
          <option key={id} value={id} lang={html}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** `onNight` when the page opens with a night sky, which the header then lies on. */
export function Header({ path, onNight }: { path: string; onNight: boolean }) {
  const { header: t } = useTexts();
  const langOf = useLinkLanguage();
  const lang = LANGUAGES[useLanguage()].html;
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
    <header lang={lang} className={`site-header${clear ? ' site-header--clear on-night' : ''}${open ? ' site-header--open' : ''}`}>
      <div className="site-header__inner">
        <a className="brand" href={`#${PATHS.home}`} aria-current={path === PATHS.home ? 'page' : undefined}>
          <MoonMark size={26} className="brand__mark" />
          <span className="brand__name">Hush</span>
        </a>
        <nav id="site-nav" className={`site-nav${open ? ' site-nav--open' : ''}`} aria-label={t.main}>
          <ul>
            {NAV.map((page) => (
              <li key={page}>
                <a href={`#${PATHS[page]}`} hrefLang={langOf(`#${PATHS[page]}`)} aria-current={path === PATHS[page] ? 'page' : undefined}>
                  {t[page]}
                </a>
              </li>
            ))}
          </ul>
          <LanguageChoice path={path} />
        </nav>
        <div className="site-header__tools">
          <button
            type="button"
            className="icon-button theme-toggle"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? t.toLight : t.toDark}
            title={theme === 'dark' ? t.light : t.dark}
          >
            {theme === 'dark' ? <SunIcon size={20} /> : <MoonIcon size={20} />}
          </button>
          <a className="button button--primary button--header" href={`#${PATHS.quiet}`} hrefLang={langOf(`#${PATHS.quiet}`)} aria-current={path === PATHS.quiet ? 'page' : undefined}>
            {t.quiet}
          </a>
          <button
            type="button"
            className="icon-button menu-button"
            aria-expanded={open}
            aria-controls="site-nav"
            aria-label={open ? t.closeMenu : t.openMenu}
            onClick={() => setOpen(!open)}
          >
            {open ? <CloseIcon size={22} /> : <MenuIcon size={22} />}
          </button>
        </div>
      </div>
    </header>
  );
}

export function Footer() {
  const { header, footer: t } = useTexts();
  const langOf = useLinkLanguage();
  const lang = LANGUAGES[useLanguage()].html;
  const groups: Array<{ title: string; links: Array<[href: string, label: string]> }> = [
    {
      title: t.use,
      links: [
        [`#${PATHS.quiet}`, header.quiet],
        [`#${PATHS.twoFiles}`, t.twoFiles],
        [`#${PATHS.meter}`, header.meter],
        [`#${PATHS.test}`, header.test],
        [`#${PATHS.printer}`, header.printer],
      ],
    },
    {
      title: t.read,
      links: [
        [`#${PATHS.how}`, header.how],
        [`#${PATHS.proof}`, t.check],
        [`#${PATHS.compare}`, t.compare],
        [`${REPO_URL}/blob/main/docs/HELP.md`, t.help],
        [`${REPO_URL}/tree/main/docs`, t.documents],
      ],
    },
    {
      title: t.source,
      links: [
        [REPO_URL, 'GitHub'],
        [`${REPO_URL}/releases`, t.downloads],
        [`${REPO_URL}/issues`, t.problem],
      ],
    },
  ];
  return (
    <footer lang={lang} className="site-footer on-night">
      <div className="site-footer__inner">
        <div className="site-footer__about">
          <span className="brand">
            <MoonMark size={26} className="brand__mark" />
            Hush
          </span>
          <p>{t.about}</p>
        </div>
        {groups.map((group) => (
          <nav key={group.title} aria-label={group.title}>
            <h2>{group.title}</h2>
            <ul>
              {group.links.map(([href, label]) => (
                <li key={href}>
                  <a href={href} hrefLang={langOf(href)} rel={href.startsWith('#') ? undefined : 'noreferrer'}>
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ))}
        <div className="site-footer__legal">
          <p>
            {t.privacy} {LOCAL_MODE ? t.local : t.hosted}
          </p>
          <p>{t.marks}</p>
        </div>
      </div>
    </footer>
  );
}
