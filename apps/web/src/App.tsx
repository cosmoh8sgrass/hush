import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Footer, Header } from './components/Chrome';
import { LANGUAGES, useLanguage, useTexts } from './i18n/language';
import { useRoute } from './lib/hooks';
import { PATHS } from './lib/route';
import { HomePage } from './pages/Home';

// The start page is in the document; the others are fetched when they are wanted, or once it has settled.
const pages = {
  [PATHS.quiet]: () => import('./pages/Tool'),
  [PATHS.test]: () => import('./pages/Test'),
  [PATHS.meter]: () => import('./pages/Meter'),
  [PATHS.follow]: () => import('./pages/Follow'),
  [PATHS.printer]: () => import('./pages/Printer'),
  [PATHS.how]: () => import('./pages/How'),
  [PATHS.proof]: () => import('./pages/Proof'),
  [PATHS.compare]: () => import('./pages/Compare'),
  [PATHS.twoFiles]: () => import('./pages/TwoFiles'),
};
const ToolPage = lazy(() => pages['/quiet']().then((m) => ({ default: m.ToolPage })));
const TestPage = lazy(() => pages['/test']().then((m) => ({ default: m.TestPage })));
const MeterPage = lazy(() => pages['/meter']().then((m) => ({ default: m.MeterPage })));
const FollowPage = lazy(() => pages['/follow']().then((m) => ({ default: m.FollowPage })));
const PrinterPage = lazy(() => pages['/printer']().then((m) => ({ default: m.PrinterPage })));
const HowPage = lazy(() => pages['/how']().then((m) => ({ default: m.HowPage })));
const ProofPage = lazy(() => pages['/proof']().then((m) => ({ default: m.ProofPage })));
const ComparePage = lazy(() => pages['/compare']().then((m) => ({ default: m.ComparePage })));
const TwoFilesPage = lazy(() => pages['/two-files']().then((m) => ({ default: m.TwoFilesPage })));

/**
 * The page at this address comes first: on a slow line the others would take their share of it.
 * With no connection these fail quietly; opening the page then asks again.
 */
export async function loadOtherPages(path: string): Promise<void> {
  if (path in pages) await pages[path as keyof typeof pages]().catch(() => {});
  for (const load of Object.values(pages)) load().catch(() => {});
}

/** Of the pages that are in English only. The start page has its own in every language. */
const TITLES: Record<string, string> = {
  [PATHS.quiet]: 'Quiet a file · Hush',
  [PATHS.test]: 'Test print · Hush',
  [PATHS.meter]: 'Noise meter · Hush',
  [PATHS.follow]: 'Your print · Hush',
  [PATHS.printer]: 'On the printer · Hush',
  [PATHS.how]: 'How it works · Hush',
  [PATHS.proof]: 'Check it yourself · Hush',
  [PATHS.compare]: 'Other ways to print quietly · Hush',
  [PATHS.twoFiles]: 'Compare two files · Hush',
};

export function App() {
  const route = useRoute();
  const atHome = route.path === PATHS.home;
  const { title, skip } = useTexts();
  const { html } = LANGUAGES[useLanguage()];
  const mainRef = useRef<HTMLElement | null>(null);
  const firstRender = useRef(true);
  // The tool keeps its file and result while the owner reads another page, so it stays
  // mounted (hidden) once it has been opened.
  const [toolOpened, setToolOpened] = useState(route.path === PATHS.quiet);

  useEffect(() => {
    document.title = atHome ? title : (TITLES[route.path] ?? 'Page not found · Hush');
    document.documentElement.lang = atHome ? html : 'en';
  }, [route.path, atHome, title, html]);

  useEffect(() => {
    if (route.path === PATHS.quiet) setToolOpened(true);
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    // A hash change does not move focus or scroll on its own; do both so keyboard and
    // screen-reader users land at the top of the new page.
    window.scrollTo(0, 0);
    mainRef.current?.focus({ preventScroll: true });
  }, [route.path]);

  const known = atHome || route.path in TITLES;

  return (
    <>
      <a className="skip-link" href="#main" lang={html} onClick={(event) => {
        // "#main" would be read as a route; move focus by hand instead.
        event.preventDefault();
        mainRef.current?.focus();
      }}>
        {skip}
      </a>
      <Header path={route.path} onNight={known} />
      <main id="main" ref={mainRef} tabIndex={-1} className="site-main">
        {atHome ? <HomePage /> : null}
        <Suspense fallback={<div className="page-wait" />}>
          {toolOpened ? (
            <div hidden={route.path !== PATHS.quiet}>
              <ToolPage active={route.path === PATHS.quiet} query={route.path === PATHS.quiet ? route.query : null} />
            </div>
          ) : null}
          {route.path === PATHS.test ? <TestPage /> : null}
          {route.path === PATHS.meter ? <MeterPage route={route} /> : null}
          {route.path === PATHS.follow ? <FollowPage route={route} /> : null}
          {route.path === PATHS.printer ? <PrinterPage /> : null}
          {route.path === PATHS.how ? <HowPage /> : null}
          {route.path === PATHS.proof ? <ProofPage /> : null}
          {route.path === PATHS.compare ? <ComparePage /> : null}
          {route.path === PATHS.twoFiles ? <TwoFilesPage /> : null}
        </Suspense>
        {known ? null : (
          <section className="page page--narrow">
            <h1>Page not found</h1>
            <p>
              There is nothing at this address. <a href={`#${PATHS.home}`}>Go to the start page</a>.
            </p>
          </section>
        )}
      </main>
      <Footer />
    </>
  );
}
